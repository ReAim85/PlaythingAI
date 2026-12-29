// /app/billing: buy credit packs through Razorpay Checkout, and see payments and credit history.
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Badge, Box, Flex, Grid, Spinner, Table, TableContainer, Tbody, Td, Text, Th, Thead, Tr, useToast,
} from '@chakra-ui/react';
import PackGrid from '../components/packGrid';
import { AppPage, Card, Notice, PageTitle, PrimaryButton, SectionLabel, TextLink } from '../components/layout';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate, rupees } from '../lib/format';
import { loadRazorpay } from '../lib/razorpay';
import { C, SERIF } from '../lib/theme';

const PAYMENT_STATUS = {
  paid: { label: 'Paid', scheme: 'green' },
  created: { label: 'Not completed', scheme: 'gray' },
  failed: { label: 'Failed', scheme: 'red' },
};

// Remembered while Checkout is open: on a phone, paying in a UPI app often reloads this tab. The webhook still adds
// the credits, so after a reload we watch the balance instead of showing nothing.
const CHECKOUT_KEY = 'playthingai.checkout';
const CHECKOUT_MAX_AGE_MS = 15 * 60 * 1000;
const POLL_EVERY_MS = 5000;
const POLL_TIMES = 12;

function rememberCheckout(checkout) {
  try {
    if (checkout) localStorage.setItem(CHECKOUT_KEY, JSON.stringify(checkout));
    else localStorage.removeItem(CHECKOUT_KEY);
  } catch {
    // storage is blocked: only the reload case is lost
  }
}

function openCheckout(userId) {
  try {
    const checkout = JSON.parse(localStorage.getItem(CHECKOUT_KEY));
    return checkout?.userId === userId && Date.now() - checkout.at < CHECKOUT_MAX_AGE_MS ? checkout : null;
  } catch {
    return null;
  }
}

const LEDGER_REASONS = {
  free_credit: 'Free interview for verifying your email',
  purchase: 'Bought credits',
  interview: 'Interview',
  refund: 'Credit returned',
  admin: 'Adjustment by support',
};

export default function Billing() {
  const { user, setUser, refreshUser } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  // sent here from the ATS screen without credits: offer the way back once they've paid.
  const returnTo = typeof location.state?.returnTo === 'string' && location.state.returnTo.startsWith('/app/')
    ? location.state.returnTo
    : null;
  const [packs, setPacks] = useState(null); // the GET /api/billing/packs response
  const [packsError, setPacksError] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState(null);
  const [buying, setBuying] = useState(null); // the pack id while Checkout is open
  const [paid, setPaid] = useState(false);
  // waiting for a payment to turn into credits: { credits (before paying), confirmed, paymentId, late }.
  // confirmed: Razorpay told us it succeeded. Without it (a reload) we don't know, and say so.
  const [waiting, setWaiting] = useState(() => {
    const checkout = openCheckout(user.id);
    return checkout ? { credits: checkout.credits, confirmed: false } : null;
  });

  useEffect(() => {
    let cancelled = false;
    api('/api/billing/packs')
      .then((data) => {
        if (!cancelled) setPacks(data);
      })
      .catch((err) => {
        if (!cancelled) setPacksError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadHistory = useCallback(() => {
    api('/api/billing/history')
      .then((data) => {
        setHistory(data);
        setHistoryError(null);
      })
      .catch((err) => setHistoryError(err.message));
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const waitingFrom = waiting && !waiting.late ? waiting.credits : null;

  useEffect(() => {
    if (waitingFrom === null) return undefined;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      const fresh = await refreshUser().catch(() => null);
      if (fresh && fresh.credits > waitingFrom) {
        rememberCheckout(null);
        setWaiting(null);
        setPaid(true);
        loadHistory();
      } else if (tries >= POLL_TIMES) {
        rememberCheckout(null);
        setWaiting((w) => (w?.confirmed ? { ...w, late: true } : null));
      }
    }, POLL_EVERY_MS);
    return () => clearInterval(timer);
  }, [waitingFrom, refreshUser, loadHistory]);

  // Checkout calls this after a successful payment; the server checks the signature and adds the credits once.
  const verifyPayment = async (response) => {
    try {
      const data = await api('/api/billing/verify', {
        method: 'POST',
        body: {
          razorpay_order_id: response.razorpay_order_id,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature,
        },
      });
      if (data.user) setUser(data.user);
      else await refreshUser();
      rememberCheckout(null);
      setWaiting(null);
      setPaid(true);
      toast({ status: 'success', title: 'Payment successful', description: 'Your credits have been added.', isClosable: true });
      loadHistory();
    } catch {
      // the payment went through; the webhook adds the credits, so wait for them instead of showing a failure.
      setWaiting({ credits: user.credits, confirmed: true, paymentId: response.razorpay_payment_id });
    } finally {
      setBuying(null);
    }
  };

  const buy = async (pack) => {
    setBuying(pack.id);
    try {
      const order = await api('/api/billing/orders', { method: 'POST', body: { packId: pack.id } });
      const Razorpay = await loadRazorpay();
      const checkout = new Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'PlaythingAI',
        description: order.name || `${order.credits} interview credits`,
        prefill: { email: order.prefill?.email || user.email, name: order.prefill?.name || user.name || '' },
        theme: { color: C.navy },
        handler: verifyPayment,
        modal: {
          ondismiss: () => {
            rememberCheckout(null);
            setBuying(null);
          },
        },
      });
      checkout.on('payment.failed', (resp) => {
        toast({
          status: 'error',
          title: 'Payment failed',
          description: resp?.error?.description || "The payment didn't go through. You can try again.",
          isClosable: true,
        });
      });
      rememberCheckout({ userId: user.id, credits: user.credits, at: Date.now() });
      setWaiting(null);
      checkout.open();
    } catch (err) {
      toast({ status: 'error', title: "Couldn't start the payment", description: err.message, isClosable: true });
      setBuying(null);
    }
  };

  const packName = (id) => packs?.packs?.find((p) => p.id === id)?.name || id;

  return (
    <AppPage>
      <PageTitle eyebrow="Billing" title="Interview credits">
        One credit runs one live interview with Karma and a scored report. Credits never expire.
      </PageTitle>

      <Card mb={8}>
        <Flex align="center" justify="space-between" gap={4} wrap="wrap">
          <Box>
            <SectionLabel mb={1}>Your balance</SectionLabel>
            <Text fontSize="2xl" fontFamily={SERIF}>
              {user.credits} {user.credits === 1 ? 'credit' : 'credits'}
            </Text>
          </Box>
          {paid && returnTo && (
            <PrimaryButton onClick={() => navigate(returnTo)}>Continue to your interview</PrimaryButton>
          )}
        </Flex>
      </Card>

      {waiting && (
        <Notice>
          {waiting.late ? (
            <>
              <b>Payment received, but your credits are taking longer than usual.</b> They are added automatically. If they
              aren't here in an hour, <TextLink to="/contact">contact us</TextLink> with payment ID {waiting.paymentId}.
            </>
          ) : waiting.confirmed ? (
            <><b>Payment received.</b> Your credits will appear here in a minute. Payment ID: {waiting.paymentId}</>
          ) : (
            <><b>Checking your last payment.</b> If you finished paying, your credits will appear here in a minute.</>
          )}
        </Notice>
      )}

      <SectionLabel>Buy credits</SectionLabel>
      {packsError ? (
        <Text fontSize="sm" color="red.500" mb={8}>{packsError}</Text>
      ) : !packs ? (
        <Spinner color={C.navy} mb={8} />
      ) : (
        <Box mb={10}>
          {!packs.enabled && (
            <Notice>
              <b>Payments are coming soon.</b> Until then, use your free interview, or add your own Gemini key in{' '}
              <TextLink to="/app/settings">Settings</TextLink> to practise for free.
            </Notice>
          )}
          {packs.enabled && !user.emailVerified && (
            <Notice>Verify your email before buying credits. Use <b>Resend email</b> in the banner above.</Notice>
          )}
          <PackGrid
            packs={packs.packs || []}
            action={packs.enabled ? (pack) => (
              <PrimaryButton w="full" onClick={() => buy(pack)} isLoading={buying === pack.id}
                isDisabled={!user.emailVerified || Boolean(buying && buying !== pack.id)}>
                Buy {pack.name || `${pack.credits} credits`}
              </PrimaryButton>
            ) : null}
          />
          {packs.enabled && (
            <Text fontSize="xs" color={C.muted} mt={4}>
              Payments are handled by Razorpay (UPI, cards, netbanking and wallets); we never see your card or UPI details.
              See the <TextLink to="/refunds">refund policy</TextLink>.
            </Text>
          )}
        </Box>
      )}

      <Grid templateColumns={{ base: '1fr', lg: '1fr 1fr' }} gap={4}>
        <Card>
          <SectionLabel>Payments</SectionLabel>
          {historyError ? (
            <Text fontSize="sm" color="red.500">{historyError}</Text>
          ) : !history ? (
            <Spinner size="sm" color={C.navy} />
          ) : !history.payments?.length ? (
            <Text fontSize="sm" color={C.muted}>No payments yet.</Text>
          ) : (
            <TableContainer>
              <Table size="sm">
                <Thead>
                  <Tr><Th>Date</Th><Th>Pack</Th><Th isNumeric>Amount</Th><Th>Status</Th></Tr>
                </Thead>
                <Tbody>
                  {history.payments.map((p) => {
                    const status = PAYMENT_STATUS[p.status] || { label: p.status, scheme: 'gray' };
                    return (
                      <Tr key={p.id}>
                        <Td>{formatDate(p.paidAt || p.createdAt)}</Td>
                        <Td>{packName(p.packId)}</Td>
                        <Td isNumeric>{rupees(p.amountPaise)}</Td>
                        <Td><Badge colorScheme={status.scheme}>{status.label}</Badge></Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </TableContainer>
          )}
        </Card>

        <Card>
          <SectionLabel>Credit history</SectionLabel>
          {historyError ? (
            <Text fontSize="sm" color="red.500">{historyError}</Text>
          ) : !history ? (
            <Spinner size="sm" color={C.navy} />
          ) : !history.ledger?.length ? (
            <Text fontSize="sm" color={C.muted}>No credit changes yet.</Text>
          ) : (
            <TableContainer>
              <Table size="sm">
                <Thead>
                  <Tr><Th>Date</Th><Th>What</Th><Th isNumeric>Change</Th><Th isNumeric>Balance</Th></Tr>
                </Thead>
                <Tbody>
                  {history.ledger.map((l, i) => (
                    <Tr key={`${l.createdAt}-${i}`}>
                      <Td>{formatDate(l.createdAt)}</Td>
                      <Td whiteSpace="normal">{LEDGER_REASONS[l.reason] || l.reason}</Td>
                      <Td isNumeric color={l.delta > 0 ? 'green.600' : C.body}>{l.delta > 0 ? `+${l.delta}` : l.delta}</Td>
                      <Td isNumeric>{l.balanceAfter}</Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </TableContainer>
          )}
        </Card>
      </Grid>
    </AppPage>
  );
}
