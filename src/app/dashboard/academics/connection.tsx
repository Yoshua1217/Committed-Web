import { useState } from "react";
import { TbDeviceDesktop, TbFlask2, TbLock, TbWifiOff } from "react-icons/tb";
import { localOrigin, type Academics } from "./use-academics";
import { Modal, when } from "./ui";
import s from "./academics.module.css";

const setup = {
  mock: { name: "Mock sync", icon: TbFlask2, help: "Try a complete sync with fictional courses. The sample database lives in memory until the service stops." },
  live: { name: "Personal test", icon: TbDeviceDesktop, help: "Only if UAlberta permits your own personal API test. Enter your own token at the hidden terminal prompt. The service forgets it when it stops. If tokens are restricted, stay in demo mode. OAuth requires an institutional developer key." },
  offline: { name: "Offline", icon: TbWifiOff, help: "Read the last protected snapshot for this Windows and Committed account. No Canvas requests are made." },
};

export function Connection({ model, close, reset }: { model: Academics; close: () => void; reset: () => void }) {
  const [choice, setChoice] = useState<keyof typeof setup>("mock");
  const [confirm, setConfirm] = useState(false);
  const { pending, mode, run, snapshot, error } = model;
  const local = localOrigin();
  const connected = mode !== "demo";
  return <Modal title={connected ? "Local connection" : "Connect Canvas"} close={close}>
    {connected ? <>
      <p className={s.lock}><TbLock size={17} /> {setup[mode].name} · {mode === "mock" ? "Synthetic data" : "This computer only"}</p>
      <p>{snapshot ? "Last successful sync · " + when(snapshot.syncedAt) : "No snapshot available for this profile."}</p>
      <p className={s.meta}>{mode === "mock" ? setup.mock.help : "The Windows-protected cache stays outside the repository. Snapshots stop opening after 30 days. Clearing removes this profile’s local grades, materials index and read status."}</p>
      <p className={s.meta}>This session ends after 30 minutes of inactivity. If you reload the app, restart the terminal service to pair again.</p>
      {confirm ? <div className={s.stack}>
        <strong>Clear this profile’s local cache?</strong>
        <p>This removes the saved snapshot and local history. Canvas stays unchanged.</p>
        <div className={s.actions}>
          <button className={s.danger} disabled={!!pending} onClick={async () => {
            if (await run("clear", { confirm: "clear-local-cache" })) reset();
          }}>Confirm clear</button>
          <button className={s.secondary} disabled={!!pending} onClick={() => setConfirm(false)}>Cancel</button>
        </div>
      </div> : <div className={s.actions}>
        <button className={s.primary} disabled={!!pending} onClick={async () => { if (await run("disconnect")) reset(); }}>Disconnect</button>
        <button className={s.secondary} disabled={!!pending} onClick={() => setConfirm(true)}>Clear local cache</button>
      </div>}
    </> : !local ? <>
      <p>This sample works without connecting to Canvas. Private setup is available only in your own local copy of Committed.</p>
      <p className={s.meta}>On the Windows computer running the service, open http://localhost:3000/dashboard/academics.</p>
    </> : <>
      <p>Keep Committed open. Run the companion in a separate private terminal from the project folder using Node 24.</p>
      <div className={s.choices}>
        {(Object.keys(setup) as (keyof typeof setup)[]).map(key => {
          const Icon = setup[key].icon;
          return <button key={key} aria-pressed={choice === key} onClick={() => setChoice(key)}><Icon size={17} />{setup[key].name}</button>;
        })}
      </div>
      <code className={s.command}>npm run academics:{choice}</code>
      <p className={s.meta}>{setup[choice].help}</p>
      <form className={s.stack} autoComplete="off" onSubmit={async event => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem("pairing") as HTMLInputElement;
        const code = input.value.trim();
        input.value = "";
        if (await run("pair", { mode: choice }, code)) reset();
      }}>
        <label className={s.stack}>
          <strong>One-time local pairing code</strong>
          <input name="pairing" className={s.input} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
            onPaste={event => { if (!/^AC-[a-f0-9]{32}$/.test(event.clipboardData.getData("text").trim())) event.preventDefault(); }}
            aria-describedby="pairing-help" placeholder="AC-…" maxLength={35} required disabled={!!pending} />
        </label>
        <p id="pairing-help" className={s.meta}>Use only the AC- code printed by the terminal. Never enter a Canvas token here or in chat.</p>
        <button className={s.primary} disabled={!!pending}>{pending === "pair" ? "Connecting…" : "Pair this computer"}</button>
      </form>
    </>}
    {error && <p role="alert" className={s.error}>{error}</p>}
  </Modal>;
}
