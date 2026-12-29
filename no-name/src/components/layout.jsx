// The site chrome (nav, footer, app shell) and the small building blocks the product pages share,
// all in the landing page's look: white and off-white, navy buttons, DM Sans and DM Serif Display.
import { useEffect, useState } from 'react';
import { Link as RouterLink, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Box, Flex, HStack, VStack, Text, Heading, Button, Badge, Spinner, Link,
  FormControl, FormLabel, FormErrorMessage, FormHelperText, Input, useToast,
} from '@chakra-ui/react';
import { useAuth } from '../lib/auth';
import { PAYMENTS_ENABLED } from '../lib/business';
import { api } from '../lib/api';
import { C, SANS, SERIF } from '../lib/theme';

const YEAR = new Date().getFullYear();

const FOOTER_LINKS = [
  ...(PAYMENTS_ENABLED ? [['Pricing', '/pricing']] : []),
  ['Terms', '/terms'],
  ['Privacy', '/privacy'],
  ...(PAYMENTS_ENABLED ? [['Refunds', '/refunds']] : []),
  ['Contact', '/contact'],
];

const APP_LINKS = [
  ['Dashboard', '/app', true],
  ['Practice', '/app/practice', false],
  ...(PAYMENTS_ENABLED ? [['Billing', '/app/billing', false]] : []),
  ['Settings', '/app/settings', false],
];

export function Logo({ to = '/', small = false }) {
  const box = small ? '22px' : '28px';
  return (
    <HStack as={RouterLink} to={to} spacing={2} _hover={{ textDecoration: 'none' }} aria-label="PlaythingAI home">
      <Box w={box} h={box} bg={C.navy} borderRadius={small ? '6px' : '8px'}
        display="flex" alignItems="center" justifyContent="center">
        <svg width={small ? 10 : 13} height={small ? 10 : 13} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
          <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
          <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        </svg>
      </Box>
      <Text fontSize={small ? 'sm' : 'md'} fontWeight="600" color={C.heading}>
        Plaything<Text as="span" color={C.muted}>.AI</Text>
      </Text>
    </HStack>
  );
}

export function PrimaryButton({ children, size = 'md', ...props }) {
  const h = size === 'lg' ? '50px' : size === 'sm' ? '36px' : '42px';
  return (
    <Button bg={C.navy} color="white" fontWeight="500" fontSize="sm" h={h} px={size === 'lg' ? 8 : 5}
      borderRadius="lg" transition="all 0.2s"
      _hover={{
        bg: C.navyCard, transform: 'translateY(-1px)', boxShadow: '0 8px 24px rgba(15,22,35,0.18)',
        textDecoration: 'none', _disabled: { bg: C.navy, transform: 'none', boxShadow: 'none' },
      }}
      _active={{ transform: 'translateY(0)' }}
      {...props}>
      {children}
    </Button>
  );
}

export function SecondaryButton({ children, size = 'md', ...props }) {
  const h = size === 'lg' ? '50px' : size === 'sm' ? '36px' : '42px';
  return (
    <Button variant="outline" bg={C.bg} color={C.heading} borderColor={C.border} fontWeight="500" fontSize="sm"
      h={h} px={5} borderRadius="lg" _hover={{ bg: C.bgMuted, textDecoration: 'none' }} {...props}>
      {children}
    </Button>
  );
}

export function TextLink({ to, children, ...props }) {
  return (
    <Link as={RouterLink} to={to} color={C.heading} fontWeight="500" textDecoration="underline"
      textUnderlineOffset="3px" {...props}>
      {children}
    </Link>
  );
}

export function Card({ children, ...props }) {
  return (
    <Box bg={C.bg} border="1px solid" borderColor={C.border} borderRadius="xl" p={{ base: 5, md: 6 }} {...props}>
      {children}
    </Box>
  );
}

export function SectionLabel({ children, ...props }) {
  return (
    <Text fontSize="xs" fontWeight="600" color={C.muted} letterSpacing="0.14em" textTransform="uppercase" mb={3} {...props}>
      {children}
    </Text>
  );
}

export function PageTitle({ eyebrow, title, children }) {
  return (
    <VStack align="flex-start" spacing={2} mb={8}>
      {eyebrow && (
        <Text fontSize="xs" fontWeight="600" color={C.muted} letterSpacing="0.2em" textTransform="uppercase">
          {eyebrow}
        </Text>
      )}
      <Heading as="h1" fontFamily={SERIF} fontWeight="400" fontSize={{ base: '3xl', md: '40px' }}
        color={C.heading} lineHeight="1.15">
        {title}
      </Heading>
      {children && <Text fontSize="md" color={C.muted} lineHeight="1.7" maxW="640px">{children}</Text>}
    </VStack>
  );
}

// A labelled input with an error or helper line under it.
export function TextField({ label, error, helper, ...inputProps }) {
  return (
    <FormControl isInvalid={Boolean(error)}>
      <FormLabel fontSize="sm" color={C.body} mb={1}>{label}</FormLabel>
      <Input bg={C.bg} borderColor={C.border} fontSize="sm" h="44px" focusBorderColor={C.navy}
        _hover={{ borderColor: C.borderMid }} {...inputProps} />
      {error ? (
        <FormErrorMessage fontSize="xs">{error}</FormErrorMessage>
      ) : helper ? (
        <FormHelperText fontSize="xs" color={C.muted}>{helper}</FormHelperText>
      ) : null}
    </FormControl>
  );
}

// An amber note, e.g. "Payments are coming soon".
export function Notice({ children, ...props }) {
  return (
    <Box bg="#fffbeb" border="1px solid" borderColor="#fde68a" color="#92400e" borderRadius="lg" px={4} py={3}
      fontSize="sm" mb={5} role="status" {...props}>
      {children}
    </Box>
  );
}

export function FullPageSpinner() {
  return (
    <Flex minH="50vh" align="center" justify="center">
      <Spinner color={C.navy} thickness="3px" size="lg" />
    </Flex>
  );
}

export function SiteNav({ anchors = [] }) {
  const { user } = useAuth();
  return (
    <Box as="nav" position="sticky" top={0} zIndex={100} bg={`${C.bg}F0`} backdropFilter="blur(16px)"
      borderBottom="1px solid" borderColor={C.border} px={{ base: 4, md: 10 }} py={4}>
      <Flex align="center" justify="space-between" maxW="1100px" mx="auto" gap={3}>
        <Logo />
        <HStack spacing={{ base: 3, md: 7 }}>
          {anchors.map(([label, href]) => (
            <Text key={href} as="a" href={href} display={{ base: 'none', lg: 'block' }} fontSize="sm"
              color={C.muted} _hover={{ color: C.heading }}>
              {label}
            </Text>
          ))}
          {PAYMENTS_ENABLED && (
            <Text as={RouterLink} to="/pricing" display={{ base: 'none', sm: 'block' }} fontSize="sm"
              color={C.muted} _hover={{ color: C.heading }}>
              Pricing
            </Text>
          )}
          {user ? (
            <PrimaryButton as={RouterLink} to="/app">Dashboard</PrimaryButton>
          ) : (
            <>
              <Text as={RouterLink} to="/login" fontSize="sm" color={C.muted} _hover={{ color: C.heading }}>
                Log in
              </Text>
              <PrimaryButton as={RouterLink} to="/signup">Sign up</PrimaryButton>
            </>
          )}
        </HStack>
      </Flex>
    </Box>
  );
}

export function Footer() {
  return (
    <Box as="footer" borderTop="1px solid" borderColor={C.border} bg={C.bg} px={{ base: 5, md: 10 }} py={8}>
      <Flex maxW="1100px" mx="auto" align={{ base: 'flex-start', md: 'center' }} justify="space-between"
        direction={{ base: 'column', md: 'row' }} gap={5}>
        <VStack align="flex-start" spacing={2}>
          <Logo small />
          <Text fontSize="xs" color={C.dim}>
            © {YEAR} PlaythingAI · AI mock interviews for job seekers in India
          </Text>
        </VStack>
        <HStack as="ul" listStyleType="none" spacing={5} flexWrap="wrap" rowGap={2}>
          {FOOTER_LINKS.map(([label, to]) => (
            <Box as="li" key={to}>
              <Text as={RouterLink} to={to} fontSize="sm" color={C.muted} _hover={{ color: C.heading }}>
                {label}
              </Text>
            </Box>
          ))}
        </HStack>
      </Flex>
    </Box>
  );
}

// Public pages: pricing, auth, legal, 404.
export function PublicPage({ children, maxW = '1100px' }) {
  return (
    <Flex direction="column" minH="100vh" bg={C.bg} color={C.heading} sx={{ fontFamily: SANS }}>
      <SiteNav />
      <Box as="main" flex="1" w="full" maxW={maxW} mx="auto" px={{ base: 5, md: 10 }} py={{ base: 10, md: 16 }}>
        {children}
      </Box>
      <Footer />
    </Flex>
  );
}

// The card the login, signup and password pages sit in.
export function AuthCard({ title, subtitle, children, footer }) {
  return (
    <PublicPage>
      <Box maxW="420px" mx="auto">
        <Card p={{ base: 6, md: 8 }}>
          <Heading as="h1" fontFamily={SERIF} fontWeight="400" fontSize="3xl" color={C.heading} mb={2}>
            {title}
          </Heading>
          {subtitle && <Text fontSize="sm" color={C.muted} lineHeight="1.7" mb={6}>{subtitle}</Text>}
          {children}
        </Card>
        {footer && <Text fontSize="sm" color={C.muted} textAlign="center" mt={5}>{footer}</Text>}
      </Box>
    </PublicPage>
  );
}

const RESEND_WAIT_SECONDS = 60;

function VerifyBanner({ email }) {
  const { refreshUser } = useAuth();
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0); // seconds until Resend works again

  // Coming back from the inbox: the email may have been verified in another tab.
  useEffect(() => {
    const check = () => {
      refreshUser().catch(() => {});
    };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [refreshUser]);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const resend = async () => {
    setSending(true);
    try {
      await api('/api/auth/resend-verification', { method: 'POST' });
      setWait(RESEND_WAIT_SECONDS);
      toast({ status: 'success', title: 'Verification email sent', description: `Check ${email}, and your spam folder.`, isClosable: true });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't send the email", description: err.message, isClosable: true });
    } finally {
      setSending(false);
    }
  };

  return (
    <Box bg="#fffbeb" borderBottom="1px solid" borderColor="#fde68a" px={{ base: 4, md: 10 }} py={3} role="status">
      <Flex maxW="1100px" mx="auto" align="center" justify="space-between" gap={3} wrap="wrap">
        <Text fontSize="sm" color="#92400e">
          Verify your email to unlock your free interview. We sent a link to <b>{email}</b>.
          Not there? Check your spam folder.
        </Text>
        <HStack spacing={3}>
        {/@(gmail|googlemail)\.com$/i.test(email) && (
          <Link href="https://mail.google.com/" isExternal fontSize="sm" fontWeight="500" color="#92400e"
            textDecoration="underline">
            Open Gmail
          </Link>
        )}
        <Button size="sm" onClick={resend} isLoading={sending} isDisabled={wait > 0} bg="white" border="1px solid" borderColor="#fcd34d"
          color="#92400e" fontWeight="500" _hover={{ bg: '#fef3c7' }}>
          {wait > 0 ? `Resend in ${wait} s` : 'Resend email'}
        </Button>
        </HStack>
      </Flex>
    </Box>
  );
}

// Everything under /app: the app nav, the verify-email banner, the page, and the footer.
export function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/', { replace: true });
  };

  return (
    <Flex direction="column" minH="100vh" bg={C.bgOff} color={C.heading} sx={{ fontFamily: SANS }}>
      <Box as="nav" bg={C.bg} borderBottom="1px solid" borderColor={C.border} px={{ base: 4, md: 10 }} py={3}
        position="sticky" top={0} zIndex={100}>
        <Flex maxW="1100px" mx="auto" align="center" justify="space-between" wrap="wrap" rowGap={2} columnGap={6}>
          <Logo to="/app" />
          <HStack spacing={{ base: 4, md: 6 }} order={{ base: 3, md: 2 }} w={{ base: 'full', md: 'auto' }} overflowX="auto">
            {APP_LINKS.map(([label, to, end]) => (
              <Text key={to} as={NavLink} to={to} end={end} fontSize="sm" color={C.muted} whiteSpace="nowrap"
                _hover={{ color: C.heading }} _activeLink={{ color: C.heading, fontWeight: 600 }}>
                {label}
              </Text>
            ))}
          </HStack>
          <HStack spacing={3} order={{ base: 2, md: 3 }} ml={{ md: 'auto' }}>
            <Badge as={RouterLink} to={PAYMENTS_ENABLED ? '/app/billing' : '/app'} bg={C.bgMuted} color={C.heading} px={3} py={1}
              borderRadius="full" fontSize="xs" fontWeight="600" textTransform="none">
              {PAYMENTS_ENABLED
                ? `${user.credits} ${user.credits === 1 ? 'credit' : 'credits'}`
                : `${user.credits} free ${user.credits === 1 ? 'interview' : 'interviews'} left`}
            </Badge>
            <Button size="sm" variant="ghost" color={C.muted} fontWeight="500" onClick={handleLogout}>
              Log out
            </Button>
          </HStack>
        </Flex>
      </Box>
      {!user.emailVerified && <VerifyBanner email={user.email} />}
      <Box as="main" flex="1">
        <Outlet />
      </Box>
      <Footer />
    </Flex>
  );
}

// The page body inside the app shell.
export function AppPage({ children, maxW = '1100px' }) {
  return (
    <Box maxW={maxW} mx="auto" px={{ base: 4, md: 10 }} py={{ base: 8, md: 12 }}>
      {children}
    </Box>
  );
}
