import { ChartDonut, Files, Path, SignOut, SpeakerHigh, SpeakerSlash } from "@phosphor-icons/react";
import { QueryClientProvider, useMutation } from "@tanstack/react-query";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Link, Redirect, Route, Switch, useLocation } from "wouter";
import { Growing, Problem } from "./components/ui.tsx";
import { api, client, useMe, useProject, type Me } from "./lib/api.ts";
import { listenForClicks, setSound, useSound } from "./lib/sound.ts";
import { Auth } from "./panels/Auth.tsx";
import { Home } from "./panels/Home.tsx";
import { Journey } from "./panels/Journey.tsx";
import { Sources } from "./panels/Sources.tsx";
import { Stats } from "./panels/Stats.tsx";
import "./styles.css";

const TABS = [{ id: "sources", name: "Sources", Icon: Files }, { id: "stats", name: "Stats", Icon: ChartDonut }, { id: "journey", name: "Journey", Icon: Path }] as const;
type Tab = (typeof TABS)[number]["id"];

function SoundSwitch() {
  const on = useSound(), label = on ? "Turn sounds off" : "Turn sounds on";
  return <button type="button" className="icon-btn" data-sound="none" aria-label={label} title={label} onClick={() => setSound(!on)}>{on ? <SpeakerHigh size={20} /> : <SpeakerSlash size={20} />}</button>;
}

function Header({ me, children }: { me: Me; children?: React.ReactNode }) {
  const out = useMutation({ mutationFn: () => api("POST", "/logout"), onSuccess: () => { client.clear(); location.assign("/"); } });
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-bed">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-8">
        <Link href="/" aria-label="Bonsai, all projects" className="flex shrink-0 items-center gap-2.5 rounded font-display text-xl font-bold"><img src="/icon.svg" alt="" className="size-8" /><span className="hidden sm:inline">Bonsai</span></Link>
        <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
        <SoundSwitch />
        <button type="button" className="icon-btn" aria-label={`Sign out ${me.user!.name}`} title="Sign out" onClick={() => out.mutate()}><SignOut size={20} /></button>
      </div>
    </header>
  );
}

function ConnectAi({ sample }: { sample?: boolean }) {
  return (
    <div className="mb-6 rounded-panel border border-warn/40 bg-warn/10 px-5 py-4 leading-relaxed">
      <p className="font-medium text-warn">{sample ? "You're using the sample tutor" : "Connect a free AI to use your own material"}</p>
      <p className="mt-1 text-[15px]">{sample ? "Its lessons were written by hand and it can't answer freely. " : ""}Get a free key at <a className="underline underline-offset-4" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer noopener">Google AI Studio</a>, put it in the <code className="font-mono text-[0.9em]">.env</code> file as <code className="font-mono text-[0.9em]">GEMINI_API_KEY</code>, then restart Bonsai. No credit card needed.</p>
    </div>
  );
}

function ProjectPage({ id, tab, me }: { id: string; tab: string; me: Me }) {
  const { data: p, error } = useProject(id);
  const [, nav] = useLocation();
  const go = (t: Tab) => nav(`/p/${id}/${t}`);
  useEffect(() => { document.title = p ? `${p.name} | Bonsai` : "Bonsai"; return () => { document.title = "Bonsai"; }; }, [p?.name]);
  if (!TABS.some((t) => t.id === tab)) return <Redirect to={`/p/${id}/sources`} />;
  return (
    <>
      <Header me={me}>
        <span className="min-w-0 truncate font-medium text-dim sm:border-l sm:border-line sm:pl-4">{p?.name}</span>
        <nav aria-label="Project" className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-bed pb-[env(safe-area-inset-bottom)] md:static md:ml-auto md:border-0 md:pb-0">
          {TABS.map(({ id: t, name, Icon }) => (
            <Link key={t} href={`/p/${id}/${t}`} aria-current={tab === t ? "page" : undefined} className={`flex flex-1 flex-col items-center gap-0.5 press rounded-ctl px-4 py-2 text-sm font-medium md:min-h-11 md:flex-row md:gap-2 md:text-[15px] ${tab === t ? "text-leaf md:bg-stone" : "text-dim hover:text-ink"}`}><Icon size={20} weight={tab === t ? "fill" : "regular"} /> {name}</Link>
          ))}
        </nav>
      </Header>
      <main className="mx-auto max-w-7xl px-4 pb-28 pt-6 sm:px-8 md:pb-16">
        {me.ai.provider === "none" && p && <ConnectAi sample={p.sample} />}
        {error ? <Problem error={error} /> : !p ? <Growing label="Loading..." /> : tab === "sources" ? <Sources project={p} go={go} /> : tab === "stats" ? <Stats project={p} go={go} /> : <Journey project={p} go={go} />}
      </main>
    </>
  );
}

function App() {
  const { data: me, error } = useMe();
  if (error) return <div className="mx-auto max-w-lg p-10"><Problem error={error} /></div>;
  if (!me) return <Growing label="Loading..." />;
  if (!me.user) return <Auth signups={me.signups} />;
  return (
    <Switch>
      <Route path="/"><Header me={me} /><Home /></Route>
      <Route path="/p/:id/:tab">{(x) => <ProjectPage key={x.id} id={x.id} tab={x.tab} me={me} />}</Route>
      <Route path="/p/:id">{(x) => <Redirect to={`/p/${x.id}/stats`} />}</Route>
      <Route><Redirect to="/" /></Route>
    </Switch>
  );
}

listenForClicks();
createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={client}><App /></QueryClientProvider></StrictMode>);
