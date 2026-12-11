import 'dotenv/config';
import { getAdminAuth } from '../functions/src/firebase.js';

interface ParsedArgs {
  email: string | null;
  revoke: boolean;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  let email: string | null = process.env.ADMIN_EMAIL?.trim() || null;
  let revoke = false;

  for (const arg of argv) {
    if (arg === '--revoke') {
      revoke = true;
    } else if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length).trim();
    } else if (!arg.startsWith('--') && arg.includes('@') && !email) {
      email = arg.trim();
    }
  }

  return { email, revoke };
}

async function main() {
  const { email, revoke } = parseCliArgs(process.argv.slice(2));

  if (!email) {
    console.error(
      'Usage: npm run admin:grant -- --email=organizer@example.com [--revoke]\n' +
        'Or set ADMIN_EMAIL in your environment.',
    );
    process.exit(1);
  }

  const auth = getAdminAuth();

  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(email);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/user-not-found') {
      console.error(
        `No Firebase Auth account found for ${email}.\n` +
          '1. Open Firebase Console -> Authentication -> Users -> Add user (Email & Password).\n' +
          `2. Create the user for ${email} with a strong password.\n` +
          `3. Re-run: npm run admin:grant -- --email=${email}`,
      );
      process.exit(1);
    }
    throw err;
  }

  const currentClaims = { ...(userRecord.customClaims ?? {}) };

  if (revoke) {
    delete currentClaims.role;
    await auth.setCustomUserClaims(userRecord.uid, currentClaims);
    console.log(`Revoked admin role claim from ${email} (uid: ${userRecord.uid}).`);
  } else {
    await auth.setCustomUserClaims(userRecord.uid, {
      ...currentClaims,
      role: 'admin',
    });
    const verified = await auth.getUser(userRecord.uid);
    console.log(
      `Granted role=admin claim to ${verified.email} (uid: ${verified.uid}).\n` +
        'Claims active on user:',
      verified.customClaims,
    );
    console.log('Note: If the user is already signed in, sign out and sign back in to refresh.');
  }
}

main().catch((error) => {
  console.error('Failed to update admin claim:', error instanceof Error ? error.message : error);
  process.exit(1);
});
