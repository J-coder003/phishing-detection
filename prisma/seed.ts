/**
 * Seed: first super admin, default detection rules, default settings, and starter learning content.
 * Safe to run more than once: existing records are left alone.
 *
 *   npm run db:seed
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import dotenv from 'dotenv';
import { hashPassword } from '../src/lib/password';
import { DEFAULTS } from '../src/lib/settings';
import { DEFAULT_RULES } from '../src/detection/defaultRules';
import { readingTimeMinutes } from '../src/lib/text';

dotenv.config({ quiet: true });
const prisma = new PrismaClient();

async function seedAdmin() {
  const email = (process.env.SEED_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? '';
  if (!email || !password) {
    console.log('• SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set, skipping admin');
    return null;
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`• Admin ${email} already exists`);
    return existing;
  }
  const admin = await prisma.user.create({
    data: {
      email,
      displayName: process.env.SEED_ADMIN_NAME || 'Super Admin',
      passwordHash: await hashPassword(password),
      role: 'SUPER_ADMIN',
      emailVerified: true,
    },
  });
  console.log(`✓ Created super admin ${email} (change the password after first login)`);
  return admin;
}

async function seedSettings() {
  for (const [key, value] of Object.entries(DEFAULTS)) {
    await prisma.setting.upsert({ where: { key }, create: { key, value: value as Prisma.InputJsonValue }, update: {} });
  }
  console.log('✓ Settings');
}

async function seedRules(adminId: string | null) {
  if ((await prisma.rule.count()) > 0) {
    console.log('• Rules already exist, skipping');
    return;
  }
  for (const r of DEFAULT_RULES) {
    const rule = await prisma.rule.create({ data: { ...r, createdById: adminId, updatedById: adminId } });
    const { createdAt, updatedAt, ...snapshot } = rule;
    await prisma.ruleRevision.create({ data: { ruleId: rule.id, version: 1, changes: {}, snapshot: snapshot as Prisma.InputJsonValue, changedById: adminId } });
  }
  console.log(`✓ ${DEFAULT_RULES.length} detection rules`);
}

const ARTICLES = [
  {
    category: 'phishing-basics',
    slug: 'what-is-phishing',
    title: 'What is phishing?',
    summary: 'How scammers use fake messages and websites to steal logins, money and personal information.',
    body: `## Phishing in one sentence

Phishing is when someone pretends to be a trusted organisation (your bank, your university, a delivery company) to trick you into giving away passwords, card details or one-time codes.

## How it usually arrives

- **SMS and WhatsApp messages** saying your account is blocked or you've won a prize
- **Emails** that look like they come from your bank, school portal or Microsoft 365
- **Social media** messages and ads promising jobs, scholarships or cheap data

## What the attacker wants

1. Your **login details**, so they can take over your account
2. Your **card or bank details**, so they can take money
3. Your **one-time codes (OTP)**, which let them approve transactions as you

## The golden rule

If a message pushes you to act *urgently* and asks for something *secret*, stop. Go to the organisation's official app or website yourself, without using the link.`,
  },
  {
    category: 'phishing-basics',
    slug: 'how-to-spot-a-fake-login-page',
    title: 'How to spot a fake login page',
    summary: 'Five checks to do before typing your password anywhere.',
    body: `## 1. Find the real domain

Look at the part of the address right before the first single \`/\`. In \`https://login.mybank.com.secure-check.net/signin\`, the real website is **secure-check.net**, not mybank.com.

## 2. Watch for lookalike spelling

\`paypa1.com\`, \`rnicrosoft.com\` and \`gtbamk.com\` are all fakes. Read the name letter by letter.

## 3. Be suspicious of shortened links

Links like \`bit.ly/xyz\` hide the destination. Don't sign in through them.

## 4. Check for HTTPS, but don't trust it alone

A padlock means the connection is encrypted. It does **not** mean the site is genuine. Scammers use HTTPS too.

## 5. Ask: how did I get here?

If you arrived by clicking a link in a message, close the page and open the official app or type the address yourself.`,
  },
  {
    category: 'safe-online-habits',
    slug: 'protect-your-otp',
    title: 'Never share your OTP',
    summary: 'Why one-time codes are the key to your account, and who will ask you for them.',
    body: `## What an OTP does

A one-time password (OTP) approves a login or a payment. Whoever has it can act as you, just once, but once is enough.

## Who asks for OTPs?

**Only scammers.** Your bank, telecom provider, school or employer will never call, text or email to ask for an OTP.

## Common tricks

- "We sent a code by mistake, please read it back to us"
- "Your account will be blocked unless you confirm the code"
- Fake "customer care" accounts on social media

## If you already shared it

Call your bank immediately using the number on the back of your card, change your passwords, and turn on two-factor authentication everywhere you can.`,
  },
];

const QUIZ = {
  title: 'Phishing Basics Quiz',
  description: '5 questions · about 3 minutes',
  category: 'phishing-basics',
  passMarkPercent: 60,
  questions: [
    {
      type: 'SINGLE_CHOICE' as const,
      text: 'What is the real domain in https://login.mybank.com.secure-check.net/signin ?',
      explanation: 'The real domain is the part right before the first single slash: secure-check.net. Everything to its left is a subdomain that the owner of secure-check.net controls.',
      options: [
        { text: 'mybank.com', isCorrect: false },
        { text: 'secure-check.net', isCorrect: true },
        { text: 'login.mybank.com', isCorrect: false },
      ],
    },
    {
      type: 'TRUE_FALSE' as const,
      text: 'A padlock (HTTPS) in the address bar means the website is genuine.',
      explanation: 'HTTPS only means the connection is encrypted. Scam sites can and do use HTTPS.',
      options: [
        { text: 'True', isCorrect: false },
        { text: 'False', isCorrect: true },
      ],
    },
    {
      type: 'MULTIPLE_CHOICE' as const,
      text: 'Which of these are common signs of a phishing message? Select all that apply.',
      explanation: 'Urgency, requests for secrets, and unexpected links are classic signs. Using your name is not proof of anything: scammers often know it.',
      options: [
        { text: 'It says your account will be blocked today', isCorrect: true },
        { text: 'It asks for your OTP or PIN', isCorrect: true },
        { text: 'It contains a shortened link like bit.ly/…', isCorrect: true },
        { text: 'It addresses you by your first name', isCorrect: false },
      ],
    },
    {
      type: 'SINGLE_CHOICE' as const,
      text: "Someone claiming to be from your bank calls and asks you to read out a code they 'sent by mistake'. What should you do?",
      explanation: 'Banks never ask for OTPs. Hang up and call the official number on your card.',
      options: [
        { text: 'Read out the code so they can fix the mistake', isCorrect: false },
        { text: 'Hang up and call the bank using the number on your card', isCorrect: true },
        { text: 'Ask them to confirm your account number first, then share the code', isCorrect: false },
      ],
    },
    {
      type: 'SINGLE_CHOICE' as const,
      text: 'Which address is most likely a fake version of paypal.com?',
      explanation: '"paypa1" uses the number 1 in place of the letter l: a classic lookalike trick.',
      options: [
        { text: 'www.paypal.com', isCorrect: false },
        { text: 'paypa1.com', isCorrect: true },
        { text: 'paypal.com/signin', isCorrect: false },
      ],
    },
  ],
};

async function seedContent(adminId: string | null) {
  if ((await prisma.category.count()) > 0) {
    console.log('• Content already exists, skipping');
    return;
  }
  const cats = await Promise.all(
    [
      { slug: 'phishing-basics', name: 'Phishing Basics', description: 'Recognise fake messages and websites.', sortOrder: 1 },
      { slug: 'safe-online-habits', name: 'Safe Online Habits', description: 'Everyday habits that keep your accounts safe.', sortOrder: 2 },
    ].map((c) => prisma.category.create({ data: c })),
  );
  const catId = (slug: string) => cats.find((c) => c.slug === slug)!.id;

  const quiz = await prisma.quiz.create({
    data: {
      title: QUIZ.title,
      description: QUIZ.description,
      categoryId: catId(QUIZ.category),
      passMarkPercent: QUIZ.passMarkPercent,
      status: 'PUBLISHED',
      publishedAt: new Date(),
      createdById: adminId,
      updatedById: adminId,
      questions: {
        create: QUIZ.questions.map((q, qi) => ({
          type: q.type,
          text: q.text,
          explanation: q.explanation,
          position: qi,
          options: { create: q.options.map((o, oi) => ({ ...o, position: oi })) },
        })),
      },
    },
  });

  for (const a of ARTICLES) {
    await prisma.article.create({
      data: {
        slug: a.slug,
        title: a.title,
        summary: a.summary,
        body: a.body,
        categoryId: catId(a.category),
        readingTimeMinutes: readingTimeMinutes(a.body),
        relatedQuizId: a.category === 'phishing-basics' ? quiz.id : null,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        createdById: adminId,
        updatedById: adminId,
      },
    });
  }
  console.log(`✓ ${cats.length} categories, ${ARTICLES.length} articles, 1 quiz`);
}

async function main() {
  const admin = await seedAdmin();
  await seedSettings();
  await seedRules(admin?.id ?? null);
  await seedContent(admin?.id ?? null);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
