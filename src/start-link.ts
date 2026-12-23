// The link that started the app (an icon shortcut, a widget, a page's link):
// it acts once per start (flowplan#1637). The system keeps handing it out
// for as long as the app runs, and App.tsx subscribes to links again whenever
// the active instance changes – without this, "New note" came back with every
// profile switch and over the sign-in of a new instance.
//
// A link that needs an instance waits until there is one: it is handled once
// after the first setup. Pure – tested in test/start-link.test.ts.
export function startLink(initial: () => Promise<string | null | undefined>) {
  let asked: Promise<string | null | undefined> | null = null;
  let done = false;
  return async (options: { ready: boolean; needsInstance: (link: string) => boolean; open: (link: string) => void }) => {
    if (done) return;
    asked ??= initial().catch(() => null);
    const link = await asked;
    // Asked again meanwhile, and that one took it.
    if (done || !link) return;
    if (!options.ready && options.needsInstance(link)) return;
    done = true;
    options.open(link);
  };
}
