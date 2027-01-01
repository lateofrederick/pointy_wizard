import { redirect } from 'next/navigation';
import { currentUser } from '../lib/server/auth';
import { SessionProvider } from '../lib/session';
import { signInHref } from '../lib/routes';
import { EventHubPage } from '../components/app/EventHubPage';

export const metadata = { title: 'EventHub · Pointy Wizard' };

export default async function EventHubRoute() {
  const user = await currentUser();
  if (!user) redirect(signInHref('/eventhub'));

  return (
    <SessionProvider user={user}>
      <EventHubPage user={user} />
    </SessionProvider>
  );
}
