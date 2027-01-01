import { redirect } from 'next/navigation';
import { currentUser } from '../lib/server/auth';
import { SessionProvider } from '../lib/session';
import { signInHref } from '../lib/routes';
import { RunsPage } from '../components/app/RunsPage';

export const metadata = { title: 'Runs · Pointy Wizard' };

export default async function RunsRoute() {
  const user = await currentUser();
  if (!user) redirect(signInHref('/runs'));

  return (
    <SessionProvider user={user}>
      <RunsPage user={user} />
    </SessionProvider>
  );
}
