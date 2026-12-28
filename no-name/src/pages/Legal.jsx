// The pages Razorpay asks for before activating payments: Terms, Privacy, Refunds and Contact.
// Business details come from src/lib/business.js; anything still in [brackets] is a placeholder to replace.
import { Box, Heading, Link, Text, VStack } from '@chakra-ui/react';
import { BUSINESS } from '../lib/business';
import { C, SERIF } from '../lib/theme';
import { Card, PageTitle, PublicPage, TextLink } from '../components/layout';

// Shows a business detail, highlighted while it is still a [placeholder].
function Biz({ value }) {
  if (!value.startsWith('[')) return value;
  return (
    <Box as="mark" bg="#fef3c7" color="#92400e" px={1} borderRadius="sm">{value}</Box>
  );
}

function SupportEmail() {
  const email = BUSINESS.supportEmail;
  if (email.startsWith('[')) return <Biz value={email} />;
  return <Link href={`mailto:${email}`} color={C.heading} textDecoration="underline">{email}</Link>;
}

function LegalPage({ title, intro, children }) {
  return (
    <PublicPage maxW="820px">
      <PageTitle eyebrow="Legal" title={title}>{intro}</PageTitle>
      <Text fontSize="sm" color={C.muted} mt={-4} mb={10}>Last updated: {BUSINESS.lastUpdated}</Text>
      <VStack align="stretch" spacing={9}>{children}</VStack>
    </PublicPage>
  );
}

function Section({ title, children }) {
  return (
    <Box as="section">
      <Heading as="h2" fontFamily={SERIF} fontWeight="400" fontSize="2xl" color={C.heading} mb={3}>{title}</Heading>
      <VStack align="stretch" spacing={3} fontSize="sm" color={C.body} lineHeight="1.8">{children}</VStack>
    </Box>
  );
}

function List({ children }) {
  return <Box as="ul" pl={5} sx={{ '& li': { marginBottom: '6px' } }}>{children}</Box>;
}

export function Terms() {
  return (
    <LegalPage title="Terms of Service" intro="The rules for using PlaythingAI, in plain language.">
      <Section title="1. About these terms">
        <Text>
          These terms are an agreement between you and <Biz value={BUSINESS.name} /> ("PlaythingAI", "we", "us"),
          which runs the PlaythingAI website and app. By creating an account or using PlaythingAI you agree to them.
          If you don't agree, please don't use PlaythingAI.
        </Text>
      </Section>

      <Section title="2. What PlaythingAI does">
        <Text>
          PlaythingAI is a practice tool. It reads your resume, scores it against a job description (an "ATS score"),
          runs a live voice mock interview with an AI interviewer called Karma, and gives you an AI-written report.
        </Text>
        <Text>
          It does not guarantee interviews, job offers or any result with a real employer. Its scores are estimates,
          not the opinion of a real recruiter or of any real applicant tracking system.
        </Text>
      </Section>

      <Section title="3. Your account">
        <List>
          <li>You must be at least 18 years old to use PlaythingAI.</li>
          <li>Use an email address you can access, keep your password safe, and use one account per person.</li>
          <li>Tell us at <SupportEmail /> if you think someone else has used your account.</li>
        </List>
      </Section>

      <Section title="4. Credits and payments">
        <List>
          <li>Interviews are paid for with credits. One credit runs one interview, up to the time limit shown in the app.</li>
          <li>
            Credit packs and their prices are on the <TextLink to="/pricing">Pricing</TextLink> page, in Indian rupees.
            Each purchase is a one-time payment: there is no subscription and nothing renews.
          </li>
          <li>Payments are processed by Razorpay. We never receive your card, UPI or bank details.</li>
          <li>Credits don't expire, can't be moved to another account and have no cash value.</li>
          <li>The free interview credit is given once, when you verify your email address.</li>
          <li>Refunds follow our <TextLink to="/refunds">Refund and Cancellation Policy</TextLink>.</li>
        </List>
      </Section>

      <Section title="5. Using your own Gemini key">
        <Text>
          If you add your own Google Gemini API key, we use it only to run your interviews and read your resumes, and
          those interviews cost no credits. You are responsible for the key and for anything Google charges for its use
          under Google's own terms. We store the key encrypted, and you can remove it at any time in Settings.
        </Text>
      </Section>

      <Section title="6. Acceptable use">
        <Text>Please don't:</Text>
        <List>
          <li>use PlaythingAI for anything unlawful, or upload content you don't have the right to use;</li>
          <li>try to get around credits, rate limits or security, or create accounts to collect free credits;</li>
          <li>scrape, copy, reverse engineer or overload the service, or use it to build a competing service;</li>
          <li>try to make the AI interviewer produce harmful, hateful or illegal content.</li>
        </List>
      </Section>

      <Section title="7. Your content">
        <Text>
          Your resume, your answers and your transcripts remain yours. You allow us to process them only to provide
          PlaythingAI to you, for example by sending them to our AI providers to score your resume and to run and
          evaluate your interview. We don't sell your data. Our <TextLink to="/privacy">Privacy Policy</TextLink>{' '}
          explains how we handle personal data.
        </Text>
      </Section>

      <Section title="8. AI-generated content">
        <Text>
          Karma, the ATS score and the reports are produced by AI models (Google Gemini and models hosted by Cerebras).
          They can be wrong, incomplete or inconsistent. Treat them as practice feedback, not as professional career,
          legal or financial advice.
        </Text>
      </Section>

      <Section title="9. Availability and changes">
        <Text>
          We work to keep PlaythingAI running, but we can't promise it will always be available or free of errors. We may
          change features, prices (never the credits you have already bought) or these terms. If a change is significant,
          we'll tell you by email or in the app before it applies.
        </Text>
      </Section>

      <Section title="10. Ending your account">
        <Text>
          You can delete your account at any time in Settings. We may suspend or close an account that breaks these terms.
        </Text>
      </Section>

      <Section title="11. Liability">
        <Text>
          PlaythingAI is provided "as is". As far as the law allows, we are not liable for indirect or consequential losses
          (such as a missed job opportunity), and our total liability to you is limited to the amount you paid us in the
          3 months before the claim. Nothing in these terms takes away rights you have under Indian consumer protection law
          that can't be excluded.
        </Text>
      </Section>

      <Section title="12. Governing law">
        <Text>
          These terms are governed by the laws of India. The courts at <Biz value={BUSINESS.jurisdiction} /> have
          jurisdiction, without affecting any right you have as a consumer to bring a claim where you live.
        </Text>
      </Section>

      <Section title="13. Contact">
        <Text>
          <Biz value={BUSINESS.name} />, <Biz value={BUSINESS.address} />. Email: <SupportEmail />.
        </Text>
      </Section>
    </LegalPage>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Privacy Policy" intro="What we store about you, why, who processes it, and how to get it or delete it.">
      <Section title="1. Who we are">
        <Text>
          <Biz value={BUSINESS.name} /> ("PlaythingAI", "we") runs PlaythingAI and decides how your personal data is
          used. Questions and requests: <SupportEmail />.
        </Text>
      </Section>

      <Section title="2. What we store">
        <List>
          <li>
            <b>Your account:</b> your email address, your name, and a hash of your password (never the password itself),
            plus whether your email is verified, your credit balance and when you signed up.
          </li>
          <li>
            <b>Resume analyses:</b> the content parsed from your resume (such as skills, experience and education, as
            structured data), the job description you chose or pasted, and the ATS result.
          </li>
          <li>
            <b>Interviews:</b> the text transcript of each interview (what Karma and you said), any code you typed in the
            coding round, how long it lasted, and the AI evaluation.
          </li>
          <li>
            <b>Payments:</b> the pack you bought, the amount, the Razorpay order and payment IDs, the status and the dates,
            and a history of your credit balance.
          </li>
          <li>
            <b>Your Gemini API key</b>, if you add one: stored encrypted (AES-256-GCM). We only ever show its last 4 characters.
          </li>
          <li>
            <b>Security records:</b> your login sessions (stored as hashes) and the IP addresses and request logs our
            servers keep for a short time to stop abuse and fix problems.
          </li>
        </List>
      </Section>

      <Section title="3. What we don't store">
        <List>
          <li><b>Your resume file.</b> It is read in memory to extract its content and then discarded.</li>
          <li>
            <b>Your voice.</b> Interview audio goes straight from your browser to Google's Gemini Live service. We don't
            record or keep it; we keep only the text transcript.
          </li>
          <li><b>Card, UPI or bank details.</b> Razorpay collects and holds them; they never reach us.</li>
          <li><b>API keys in plain text.</b></li>
        </List>
      </Section>

      <Section title="4. How we use your data">
        <List>
          <li>To run PlaythingAI: score your resume, run and evaluate your interviews, and keep your history.</li>
          <li>To handle payments and credits.</li>
          <li>To send the emails you need: email verification and password resets.</li>
          <li>To keep PlaythingAI secure and prevent abuse, for example rate limits and one free credit per verified email.</li>
          <li>To meet legal obligations, such as keeping payment records.</li>
        </List>
        <Text>We don't show ads, we don't sell your data, and we don't use it to train AI models of our own.</Text>
      </Section>

      <Section title="5. Who processes your data for us">
        <List>
          <li><b>Google (Gemini):</b> reading your resume and running the live voice interview. With your own key, these requests run on your Google account.</li>
          <li><b>Cerebras:</b> the ATS check, resume improvement suggestions and the interview evaluation.</li>
          <li><b>Razorpay:</b> payments.</li>
          <li><b>Resend:</b> verification and password-reset emails.</li>
          <li><b>Railway:</b> our servers and database. <b>Vercel:</b> hosting this website.</li>
        </List>
        <Text>They process data on our behalf to provide PlaythingAI. Some of them process it outside India.</Text>
      </Section>

      <Section title="6. How long we keep it">
        <Text>
          We keep your data until you delete your account. Deleting it removes your profile, resume analyses, interviews,
          sessions and saved key. Payment records are kept, no longer linked to you, for as long as tax and accounting
          law requires. We also keep a one-way hash of your email address, only so the same inbox can't claim the free
          interview twice. Short-lived server logs are deleted on a rolling basis.
        </Text>
      </Section>

      <Section title="7. Your rights">
        <Text>Under India's Digital Personal Data Protection Act, 2023, you can:</Text>
        <List>
          <li><b>Get a copy of your data:</b> Settings → Export my data downloads everything as a JSON file.</li>
          <li><b>Correct it:</b> change your name in Settings, or write to us about anything else.</li>
          <li><b>Delete it:</b> Settings → Delete account removes your account and data, which also withdraws your consent.</li>
          <li>
            <b>Raise a grievance</b> with our grievance officer, <Biz value={BUSINESS.grievanceOfficer} />, at{' '}
            <SupportEmail />. If you're not satisfied with our answer, you can complain to the Data Protection Board of India.
          </li>
        </List>
      </Section>

      <Section title="8. Browser storage">
        <Text>
          We keep your login token in your browser's local storage so you stay logged in, and a copy of a running
          interview's transcript until its report is ready, so a dropped connection doesn't lose it. We don't use advertising or
          tracking cookies. Razorpay's checkout may set its own cookies when you pay.
        </Text>
      </Section>

      <Section title="9. Security">
        <Text>
          Connections are encrypted (HTTPS), passwords and session tokens are stored only as hashes, API keys are
          encrypted, and requests are rate limited. No system is perfectly secure: if a breach affects your data, we'll
          tell you and the authorities as the law requires.
        </Text>
      </Section>

      <Section title="10. Changes to this policy">
        <Text>
          When we change this policy we'll update this page and the date at the top. If a change is significant we'll
          also email you.
        </Text>
      </Section>

      <Section title="11. Contact">
        <Text>
          <Biz value={BUSINESS.name} />, <Biz value={BUSINESS.address} />. Email: <SupportEmail />.
        </Text>
      </Section>
    </LegalPage>
  );
}

export function Refunds() {
  return (
    <LegalPage title="Refund and Cancellation Policy" intro="How credits, cancellations and refunds work.">
      <Section title="What you buy">
        <Text>
          PlaythingAI sells interview credits, a digital service. One credit runs one live AI mock interview with a
          scored report. Prices are on the <TextLink to="/pricing">Pricing</TextLink> page.
        </Text>
      </Section>

      <Section title="Cancellation">
        <Text>
          Every purchase is a one-time payment. Nothing renews automatically, so there is no subscription to cancel, and
          you can stop using PlaythingAI at any time.
        </Text>
      </Section>

      <Section title="Credits">
        <List>
          <li>Credits don't expire. Unused credits stay in your account until you use them.</li>
          <li>Once a credit has been used for an interview, it can't be refunded in cash.</li>
          <li>
            If a call never connects, its credit comes back to your account automatically, up to once a week. For anything
            else that went wrong on our side, write to us and we'll put it right.
          </li>
          <li>
            If you bought credits by mistake and haven't used them, write to us within 7 days of the purchase; we review
            these requests case by case.
          </li>
        </List>
      </Section>

      <Section title="Payment problems">
        <Text>
          If you were charged but didn't get your credits, were charged twice, or a failed payment was debited, contact us
          at <SupportEmail /> <b>within 7 days of the payment</b>. Include the email on your account and the Razorpay
          payment ID from your payment confirmation or bank statement.
        </Text>
        <Text>
          Many of these sort themselves out: a successful payment is credited automatically within a few minutes, and
          money taken for a failed payment is normally returned by Razorpay or your bank.
        </Text>
      </Section>

      <Section title="How refunds are paid">
        <Text>
          When a refund is approved, it goes back to the original payment method (the same UPI account, card or bank
          account) within <b>5-7 working days</b>. We can't refund to a different account or in cash.
        </Text>
      </Section>

      <Section title="Deleting your account">
        <Text>
          Deleting your account removes any unused credits, and they can't be restored or refunded afterwards. Ask for any
          refund before you delete your account.
        </Text>
      </Section>

      <Section title="Contact">
        <Text>
          <Biz value={BUSINESS.name} />, <Biz value={BUSINESS.address} />. Email: <SupportEmail />.
        </Text>
      </Section>
    </LegalPage>
  );
}

export function Contact() {
  return (
    <PublicPage maxW="820px">
      <PageTitle eyebrow="Contact" title="Get in touch">
        Questions about your account, a payment or a refund? Write to us and we aim to reply within 2 working days.
      </PageTitle>
      <Card>
        <VStack align="stretch" spacing={4} fontSize="sm" color={C.body}>
          <Box>
            <Text fontWeight="600" color={C.heading}>Email</Text>
            <SupportEmail />
          </Box>
          <Box>
            <Text fontWeight="600" color={C.heading}>Business name</Text>
            <Biz value={BUSINESS.name} />
          </Box>
          <Box>
            <Text fontWeight="600" color={C.heading}>Registered address</Text>
            <Biz value={BUSINESS.address} />
          </Box>
          <Box>
            <Text fontWeight="600" color={C.heading}>Phone</Text>
            <Biz value={BUSINESS.phone} />
          </Box>
          <Box>
            <Text fontWeight="600" color={C.heading}>Grievance officer</Text>
            <Biz value={BUSINESS.grievanceOfficer} />, reachable at the email above.
          </Box>
        </VStack>
      </Card>
      <Text fontSize="sm" color={C.muted} mt={6} lineHeight="1.7">
        For a payment problem, include the email on your account and the Razorpay payment ID. See also our{' '}
        <TextLink to="/refunds">Refund and Cancellation Policy</TextLink>, <TextLink to="/terms">Terms</TextLink> and{' '}
        <TextLink to="/privacy">Privacy Policy</TextLink>.
      </Text>
    </PublicPage>
  );
}
