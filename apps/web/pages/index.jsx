import Head from "next/head";
import { useEffect, useRef, useState } from "react";
import { Activity, ArrowUp, AudioLines, Bell, BellRing, Check, ChevronDown, PanelLeft, Cpu, CodeXml, FileSearch,
  MicOff, Square, Terminal, X, Bug, PanelRight, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AppSidebar } from "@/components/app-sidebar";
import { ModelIcon } from "@/components/model-icon";
import { connect } from "@/lib/session";

const suggestions = [
  [FileSearch, "Explore code", "Explain how this project is organized and where execution starts."],
  [Bug, "Debug an issue", "Help me debug this issue:\n"],
  [CodeXml, "Review changes", "Review the changes for bugs and missing tests."],
];

function Approval({ item, session }) {
  const [pending, setPending] = useState(false);
  async function decide(action) {
    setPending(true);
    if (!await session.act(action + "/" + item.id)) setPending(false);
  }
  return <section>
    <strong>Allow once · {item.name}</strong>
    <pre>{item.summary}</pre>
    <Button variant="outline" disabled={pending} onClick={() => decide("deny")}>Deny</Button>
    <Button disabled={pending} onClick={() => decide("approve")}>Approve once</Button>
  </section>;
}

export default function Home() {
  const [state, update] = useState({ messages: [], tools: [], approvals: [] });
  const [expanded, setExpanded] = useState(false);
  const drawer = useRef(null);
  const [panel, setPanel] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const client = useRef(null), chat = useRef(null), prompt = useRef(null), tail = useRef(true);
  const { messages, tools, approvals, busy, live, alerts, connected, closed, model, host, notice } = state;
  const empty = !messages.length && !approvals.length && !busy;
  const turns = messages.filter(m => m.role === "user");
  const edits = tools.filter(t => t.change);
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify({ messages, tools }, null, 2)], { type: "application/json" }));
    link.download = "dots-session.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  useEffect(() => {
    const session = client.current = connect(update);
    return () => session.dispose();
  }, []);
  useEffect(() => {
    if (tail.current && chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [messages, busy]);
  async function send(event) {
    event.preventDefault();
    if (!connected || !draft.trim() || sending) return;
    setSending(true);
    tail.current = true;
    if (await client.current.act("send", draft)) setDraft(value => value === draft ? "" : value);
    setSending(false);
    prompt.current?.focus();
  }
  const status = closed ? "Disconnected" : connected ? busy ? "Working" : null :
    state.connected === false ? "Reconnecting…" : "Pairing…";
  return <>
    <Head><link rel="icon" href="/favicon.svg"/><title>{state.title || "dots.code"}</title><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/></Head>
    <div className="shell">
      <AppSidebar expanded={expanded} drawer={drawer} panel={panel} setPanel={setPanel} download={download}
        onConversation={() => { setPanel(false); prompt.current.focus(); }}/>
      <main className={empty ? "empty" : ""}>
        <header>
          <div className="row">
            <Button size="icon" variant="ghost" className="trigger" title="Toggle sidebar" aria-label="Toggle sidebar"
              onClick={() => window.matchMedia("(max-width:680px)").matches ? drawer.current.showModal() : setExpanded(!expanded)}>
              <PanelLeft/>
            </Button>
            <span className="title">{turns[0]?.text || "New session"}</span>
            {status && <span className="status" role="status">{status}</span>}
            <div className="actions">
              <Button id="alerts" title="Alerts" aria-label="Alerts" aria-pressed={!!alerts} size="icon" variant="ghost"
                onClick={() => client.current.alerts()}>{alerts ? <BellRing/> : <Bell/>}</Button>
              <Button aria-label="Session activity" title="Session activity" aria-expanded={!!panel} variant="ghost" size="icon"
                onClick={() => setPanel(panel ? false : "Session activity")}><PanelRight/></Button>
            </div>
          </div>
        </header>
        {empty ? <div className="intro">
          <h1>{closed ? "Session disconnected" : live ? "Listening…" : <img src="/logo.svg" alt="dots.code" width="224"/>}</h1>
        </div> : <div className="history" ref={chat} onScroll={e => {
          const box = e.currentTarget;
          tail.current = box.scrollHeight - box.scrollTop - box.clientHeight < 64;
        }}>
          <section id="chat" aria-label="Conversation">
            {messages.map(({role, text},i) => text && <article id={"message-" + i} key={i} className={role}>
              {role === "assistant" && <b>dots.code</b>}<div>{text}</div>
            </article>)}
            {busy && <div className="progress"><Activity size={16}/>{tools.findLast(t=>t.status==="running")?.name || "Thinking…"}</div>}
          </section>
        </div>}
        <div className="dock">
          <div id="approvals" aria-live="polite">{approvals.map(item =>
            <Approval key={item.id} session={client.current} item={item}/>)}</div>
          <form onSubmit={send}>
            <Textarea id="prompt" ref={prompt} rows={2} value={draft} disabled={!connected}
              onChange={e => setDraft(e.target.value)} placeholder={busy ? "Queue a message or /steer…" : "Ask Dots anything…"}
              aria-label="Message Dots" onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form.requestSubmit();
                }
              }}/>
            <div className="toolbar">
              <button className="model" title={model} type="button" onClick={() => setPanel("Session activity")}>
                {model && <><ModelIcon model={model}/><span>{model}</span><ChevronDown size={14}/></>}
              </button>
              <div className="grow"/>
              {busy && <Button id="cancel" type="button" size="icon" variant="outline" title="Stop task"
                aria-label="Stop task" onClick={() => client.current.cancel()}><Square fill="currentColor"/></Button>}
              {live && <Button id="stop-live" type="button" size="icon" aria-label="End Live" title="End Live"
                onClick={() => client.current.stopLive()}><MicOff/></Button>}
              {draft.trim() ? <Button id="send" type="submit" size="icon" aria-label="Send" title="Send"
                disabled={!connected || sending}><ArrowUp/></Button> :
                !live && <Button id="live" type="button" size="icon" disabled={!connected} aria-label="Start Live"
                  title="Start Live · Speech recognition may use your browser’s online service"
                  onClick={() => client.current.listen()}><AudioLines/></Button>}
            </div>
          </form>
          {notice && <p className="notice" role="status">{notice}</p>}
          {empty && !closed && <div className="ideas">{suggestions.map(([Icon,label,text]) =>
            <Button key={label} aria-label={label} variant="ghost" disabled={!connected} onClick={() => {setDraft(text);prompt.current.focus();}}>
              <Icon/><span>{label.split(" ")[0]}<span className="max-[470px]:hidden">{label.slice(label.indexOf(" "))}</span></span>
            </Button>)}</div>}
          {!empty && <div className="tips">{turns.length} turns · {tools.length} tool calls · {edits.length} edit previews</div>}
        </div>
      </main>
      {panel && <>
        <button className="overlay" aria-label="Close activity" onClick={() => setPanel(false)}/>
        <aside>
          <div className="row"><h2>{panel}</h2><Button size="icon" variant="ghost" aria-label="Close" onClick={() => setPanel(false)}><X/></Button></div>
          {panel === "Search" ? <>
            <input type="search" autoFocus placeholder="Search messages" aria-label="Search messages" value={query} onChange={e => setQuery(e.target.value)}/>
            {messages.map(({text, role}, i) => text && text.toLowerCase().includes(query.toLowerCase()) &&
              <button className="result" key={i} onClick={() => {
                tail.current = false;
                setPanel(false);
                requestAnimationFrame(() => document.getElementById("message-" + i)?.scrollIntoView({ block: "center" }));
              }}><b>{role}</b><span>{text}</span></button>)}
          </> : panel === "Changes" ? <Trace tools={edits} changes/> : <>
            <h3><Cpu/> Session context</h3>
            <dl>{Object.entries({ Model: model, Host: host, Mode: live ? "Live" : "Text", Turns: turns.length,
              "Tool calls": tools.length, "Edit previews": edits.length }).map(([key,value]) =>
              <div className="row" key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
            <h3><Terminal/> Tool trace</h3>
            <Trace tools={tools}/>
          </>}
        </aside>
      </>}
    </div>
  </>;
}

function Trace({ tools, changes }) {
  if (!tools.length) return <p>{changes ? "No edit previews yet." : "No tool calls yet."}</p>;
  return tools.map(t => <div className="tool" key={t.id}>
    <div className="row">{t.name}<small>{t.status === "done" ? <Check size={14}/> : t.status === "failed" ? <CircleAlert size={14}/> : null}{t.status}</small></div>
    {t.change && <details open={changes}><summary>View edit</summary><pre>{t.change}</pre></details>}
  </div>);
}
