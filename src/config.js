const env = process.env;
const production = env.VERCEL_PROJECT_PRODUCTION_URL && `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
const publicUrl = (env.PUBLIC_URL || production || 'http://localhost:3000').replace(/\/$/, '');
const host = new URL(publicUrl).hostname;

export const config = {
  publicUrl,
  databaseUrl: env.DATABASE_URL || env.POSTGRES_URL || '',
  appPassword: env.APP_PASSWORD || '',
  cronSecret: env.CRON_SECRET || '',
  webhookSecret: env.WEBHOOK_SECRET || '',
  timezone: env.TIMEZONE || 'Asia/Kolkata',
  smtp: {
    host: env.SMTP_HOST || 'smtp.mailer91.com',
    port: Number(env.SMTP_PORT || 587),
    user: env.SMTP_USER || '',
    password: env.SMTP_PASSWORD || '',
  },
  fromName: env.FROM_NAME || 'Arinox',
  fromEmail: env.FROM_EMAIL || '',
  replyTo: env.REPLY_TO || '',
  // On a local address, unsubscribe links do not work for recipients.
  isLocal: host === 'localhost' || host.startsWith('127.') || host.endsWith('.localhost'),
  allowLocalSequences: env.ALLOW_LOCAL_SEQUENCES === 'true',
  // Preview copies on Vercel can share the live database, so only production sends sequences.
  isPreview: Boolean(env.VERCEL_ENV) && env.VERCEL_ENV !== 'production',
  aiReady: Boolean(env.ANTHROPIC_API_KEY),
  model: env.ASSISTANT_MODEL || 'claude-opus-5-6',
};

const localMail = ['localhost', '127.0.0.1'].includes(config.smtp.host); // a test inbox needs no login
config.mailReady = Boolean(config.fromEmail && (localMail || (config.smtp.user && config.smtp.password)));

/** Settings still to be filled in, in words for the screen. */
export const missingSettings = () => [
  !config.aiReady && 'ANTHROPIC_API_KEY (the AI)',
  !config.fromEmail && 'FROM_EMAIL (sender address)',
  !localMail && !config.smtp.user && 'SMTP_USER (MSG91 username)',
  !localMail && !config.smtp.password && 'SMTP_PASSWORD (MSG91 password)',
  !config.cronSecret && 'CRON_SECRET (timed sending)',
].filter(Boolean);
