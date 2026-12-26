import { useState } from "react";
import { TbDeviceDesktop, TbFlask2, TbLock, TbWifiOff } from "react-icons/tb";
import { localOrigin, localSetupMode } from "@/lib/academics-setup";
import type { Academics } from "./use-academics";
import { Modal, when } from "./ui";
import s from "./academics.module.css";

const setup = {
  mock: { name: "Mock sync", icon: TbFlask2, help: "Try a complete sync with fictional courses. The sample database lives in memory until the service stops." },
  live: { name: "Personal test", icon: TbDeviceDesktop, help: "If UAlberta permits personal testing, check Canvas Account → Settings → Approved Integrations. Enter your own token at the hidden terminal prompt only. It stays in memory until you stop the service." },
  offline: { name: "Offline", icon: TbWifiOff, help: "Read the last protected snapshot for this Windows and Committed account. No Canvas requests are made." },
};

export function Connection({ model, close, reset }: { model: Academics; close: () => void; reset: () => void }) {
  const [choice, setChoice] = useState<keyof typeof setup>(() => localSetupMode() ?? "live");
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
        <p>This removes the saved snapshot, grading outlines and local grade history. PDFs and annotations saved in Notes stay on this computer. Canvas stays unchanged.</p>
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
      <p className={s.lock}><TbLock size={17} />Your courses stay on your computer</p>
      <p>On your Windows computer, open the Committed-Web folder and double-click <strong>Start Canvas.cmd</strong>. It opens a private terminal and the local app.</p>
      <p className={s.meta}>Already running it? Open the local app on that same computer and sign in. Only the one-time pairing code goes into Committed.</p>
      <div className={s.actions}>
        <a className={s.primary} href="http://localhost:3000/dashboard/academics?canvasSetup=live" target="_blank" rel="noreferrer noopener"><TbDeviceDesktop size={16} />Open local app</a>
        <button className={s.secondary} onClick={close}><TbFlask2 size={16} />Try sample courses</button>
      </div>
      <p className={s.meta}>On a phone? Localhost points to the phone itself. Try the sample courses here, including grades and PDF annotations.</p>
    </> : <>
      <p>Choose the mode shown in your private terminal. If you already have a pairing code, enter it below.</p>
      <div className={s.choices}>
        {(Object.keys(setup) as (keyof typeof setup)[]).map(key => {
          const Icon = setup[key].icon;
          return <button key={key} aria-pressed={choice === key} onClick={() => setChoice(key)}><Icon size={17} />{setup[key].name}</button>;
        })}
      </div>
      {choice === "live" && <p className={s.meta}>For first setup, double-click <strong>Start Canvas.cmd</strong> in Committed-Web or run this command from the project folder.</p>}
      <code className={s.command}>npm run academics:{choice}</code>
      <p className={s.meta}>{setup[choice].help}</p>
      {choice === "live" && <p className={s.meta}>No New Access Token option or unsure about permission? Use Mock sync or check with <a href="https://www.ualberta.ca/en/centre-for-teaching-and-learning/canvas-supports/ask-for-help.html" target="_blank" rel="noreferrer noopener" className={s.link}>UAlberta Canvas support</a>.</p>}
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
