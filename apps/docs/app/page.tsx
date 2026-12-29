"use client";

import "@fontsource-variable/space-grotesk/index.css";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "fumadocs-ui/provider/base";
import { ArrowDown, ArrowRight, ArrowUpRight, AudioLines, Check, Copy, Moon, PanelsTopLeft, Pause, Play, SquareTerminal, Sun } from "lucide-react";
import { Brand, repository } from "./brand";
import { Field } from "./field";

const modes = [
  { title: "Terminal", line: "In the terminal.", icon: SquareTerminal, guide: "/docs/terminal",
    command: "dots --access read", input: "Where does the CLI start?",
    output: ["Search   apps/cli", "Read     apps/cli/main.ts"],
    answer: "The CLI starts in apps/cli/main.ts. Commander routes your prompt to chat(), which opens the runtime." },
  { title: "Web UI", line: "In the browser.", icon: PanelsTopLeft, guide: "/docs/web",
    command: "dots", input: "/remote-control",
    output: ["Private pairing link (expires in 2 minutes)", "Open the link in your browser."],
    answer: "Continue the same conversation in your browser. Type /remote-control off in the terminal to revoke access." },
  { title: "Live", line: "With your voice.", icon: AudioLines, guide: "/docs/web",
    command: "dots web", input: "Talk me through the next change.",
    output: ["Open the private link.", "Select the waveform to start Live."],
    answer: "Speak to interrupt playback. Say “stop” to cancel the task, or select End Live to turn off voice input." },
];
const install = "npm install -g @saurlax/dots.code";
const guides = [
  ["terminal", "Terminal chat", "Queue a follow-up or steer a task."],
  ["projects", "Projects", "Connect directories and resume work."],
  ["tools", "Tool permissions", "Choose what the agent can access."],
  ["web", "Web UI and Live", "Pair a browser and talk to Dots."],
];

function Decode({ text, animate }: { text: string; animate: boolean }) {
  const [value, setValue] = useState(text);
  useEffect(() => {
    if (!animate) return;
    const glyphs = "dots.code-=<>/01";
    let step = 0;
    const timer = setInterval(() => {
      step++;
      setValue(Array.from(text, (letter, i) => {
        if (i < step || letter === " ") return letter;
        return glyphs[(step * 3 + i * 7) % glyphs.length];
      }).join(""));
      if (step >= text.length) clearInterval(timer);
    }, 36);
    return () => clearInterval(timer);
  }, [animate, text]);
  return <span className="decoded" aria-hidden="true">{animate ? value : text}</span>;
}

export default function Home() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mode, select] = useState(0);
  const [playing, play] = useState(false);
  const [inView, setInView] = useState(false);
  const hero = useRef<HTMLDivElement>(null);
  const [copied, copy] = useState("");
  const current = modes[mode];

  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => play(!motion.matches);
    update();
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      setInView(entry.intersectionRatio >= .65);
    }, { threshold: .65 });
    observer.observe(hero.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => copy(""), 2200);
    return () => clearTimeout(timer);
  }, [copied]);

  return <main className="home">
    <header><div className="wrap">
      <Brand/>
      <a href="#session" className="demo-link">Demo</a>
      <Link href="/docs">Docs</Link>
      <a href={repository}>GitHub <ArrowUpRight size={15}/></a>
      <button aria-label="Toggle theme" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
        <Sun size={19} className="hidden dark:block"/><Moon size={18} className="dark:hidden"/>
      </button>
    </div></header>

    <section className="mint">
      <div className="wrap">
        <div className="hero" ref={hero}>
          <div className="pitch">
            <div className="eyebrow"><i/> Open-source coding agent</div>
            <h1>Code with Dots.<br/><span className="sr-only">{current.line}</span>
              <Decode key={mode} text={current.line} animate={playing}/>
            </h1>
            <p>Trace code across repositories, review changes, and talk through a fix. You choose what Dots can read and run.</p>
            <div className="cta">
              <Link href="/docs">Get started <ArrowRight size={18}/></Link>
              <a href="#session">See it in action <ArrowDown size={17}/></a>
            </div>
            <div className="install">
              <code>{install}</code>
              <button aria-label="Copy install command" title="Copy install command" onClick={async () => {
                try { await navigator.clipboard.writeText(install); copy("Copied"); }
                catch { copy("Select the command to copy"); }
              }}>{copied === "Copied" ? <Check size={16}/> : <Copy size={16}/>}</button>
              <span role="status">{copied}</span>
            </div>
          </div>
          <div className="scene">
            <Field mode={mode} animate={playing} dark={resolvedTheme === "dark"}/>
          </div>
        </div>
        <div className="controls">
          {modes.map(({ title, icon: Icon }, i) => <button key={title} aria-pressed={mode === i}
            onClick={() => select(i)}>
            <span>0{i + 1}</span><Icon size={17}/>{title}
            {mode === i && <i className={playing && inView ? "running" : ""}
              onAnimationEnd={() => { if (playing && inView) select((i + 1) % modes.length); }}/>}
          </button>)}
          <button aria-label={playing ? "Pause animation" : "Play animation"} onClick={() => play(!playing)}>
            {playing ? <Pause size={16}/> : <Play size={16}/>}
          </button>
        </div>
      </div>
    </section>
    <section className="wrap session" id="session">
      <div>
        <div className="eyebrow">Session preview</div>
        <h2>{current.title}</h2>
        <p>Explore the development version of dots.code. Choose a mode above to see a different example.</p>
        <Link href={current.guide}>Read the guide <ArrowRight size={16}/></Link>
      </div>
      <div className="shell" key={mode}>
        <div className="bar"><i/><i/><i/><span>dots.code / {current.title}</span></div>
        <div className={playing ? "reveal" : ""}>
          <code><b>$</b> {current.command}</code>
          <code><b>›</b> {current.input}</code>
          <pre>{current.output.join("\n")}</pre>
          <code>{current.answer}</code>
        </div>
      </div>
    </section>
    <nav aria-label="Guides" className="wrap">
      {guides.map(([slug, name, summary]) => <Link key={slug} href={"/docs/" + slug}>
        <strong>{name}<ArrowUpRight size={17}/></strong>{summary}
      </Link>)}
    </nav>
    <footer className="wrap"><Brand/><span>A community project independent of Dots Studio.</span></footer>
  </main>;
}
