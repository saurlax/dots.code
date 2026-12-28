// A pairing credential belongs to this tab. Only the fragment carries the one-use ticket.
export function connect(update) {
  const ticket = location.hash.slice(1);
  history.replaceState(history.state, "", "/");
  let access = sessionStorage.getItem("dots.rc");
  const state = { messages: [], tools: [], approvals: [], connected: false, busy: false, live: false, alerts: false };
  const publish = patch => update({ ...Object.assign(state, patch) });
  const voice = window.speechSynthesis;
  let mic, interrupted = false, pending = "", closed = false;
  const lifetime = new AbortController();

  function request(route, body, key = access) {
    return fetch("/" + route, { method: "POST", headers: { Authorization: "Bearer " + key }, body, signal: lifetime.signal });
  }
  function silence() {
    interrupted = true;
    pending = "";
    voice?.cancel();
  }
  function stopLive() {
    silence();
    const previous = mic;
    mic = undefined;
    previous?.abort();
    publish({ live: false, notice: "" });
  }
  function close(revoke = true) {
    if (closed) return;
    closed = true;
    lifetime.abort();
    window.removeEventListener("pagehide", stopLive);
    stopLive();
    if (revoke) sessionStorage.removeItem("dots.rc");
    publish({ connected: false, closed: true, approvals: [], busy: false });
  }
  async function act(route, body) {
    if (!state.connected) return false;
    try {
      const response = await request(route, body);
      if (response.ok) return true;
      if (response.status === 403) close();
      if (response.status === 409 && route === "send") {
        publish({ notice: "Message not accepted. Check the current task and try again." });
        return false;
      }
      publish({ notice: response.status === 409 ? "Approval expired." : response.status === 413 ?
        "Message too long." : "Request rejected. Send text or /steer followed by a correction." });
    } catch {
      if (!closed) publish({ notice: "Delivery uncertain. Check the conversation before resending." });
    }
    return false;
  }
  function cancel() {
    silence();
    void act("cancel");
  }
  function speak(delta, final = false) {
    if (!mic || interrupted) return;
    pending += delta;
    while (pending) {
      const at = pending.search(/[。！？!?\n]|\.(?=\s|$)/u);
      if (at < 0 && !final && pending.length < 180) return;
      let end = at < 0 ? pending.length : at + 1;
      if (end > 180) {
        const space = pending.lastIndexOf(" ", 180);
        end = space > 80 ? space : 180;
      }
      const phrase = pending.slice(0, end).trim();
      pending = pending.slice(end);
      if (phrase) {
        const utterance = new SpeechSynthesisUtterance(phrase);
        utterance.lang = mic.lang;
        voice.speak(utterance);
      }
    }
  }
  function listen() {
    if (mic) return silence();
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition || !voice) return publish({ notice: "Voice unavailable. Use a browser with Web Speech support." });
    const input = mic = new Recognition();
    input.lang = navigator.language;
    input.continuous = true;
    input.interimResults = true;
    input.onspeechstart = () => { if (input === mic) silence(); };
    input.onresult = event => {
      if (input !== mic) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i], text = result[0].transcript.trim();
        if (!text) continue;
        publish({ notice: text });
        if (!result.isFinal) continue;
        if (/^(stop|cancel task|停止|停止操作|取消任务)[.!。！]?$/i.test(text)) cancel();
        else void act("send", state.busy ? "/steer " + text : text);
      }
    };
    input.onerror = event => {
      if (input !== mic || event.error === "no-speech") return;
      stopLive();
      publish({ notice: "Voice stopped: " + event.error });
    };
    function start() {
      if (input !== mic || !state.connected) return;
      try { input.start(); }
      catch { stopLive(); publish({ notice: "Unable to start microphone." }); }
    }
    input.onend = () => { if (input === mic) setTimeout(start, 300); };
    publish({ live: true, notice: "Listening · Say “stop” to cancel" });
    start();
  }
  function notify(title) {
    if (!state.alerts) return;
    publish({ title: title + " · dots.code" });
    if (window.Notification?.permission === "granted") {
      try { new Notification("dots.code", { body: title }); }
      catch { publish({ notice: title }); }
    }
  }
  function receive(event) {
    switch (event.type) {
      case "snapshot":
        if (event.reset) silence();
        publish({ connected: true, model: event.model, host: event.host, busy: event.busy, notice: "",
          messages: event.current ? [...event.history, event.current] : event.history,
          tools: [...event.completed, ...event.tools.map(([id, name]) => ({ id, name, status: "running" }))] });
        break;
      case "busy":
        if (state.busy && !event.value) notify("Agent run ended");
        publish({ busy: event.value });
        break;
      case "approval":
        publish({ approvals: [...state.approvals, event] });
        notify("Approval needed");
        break;
      case "resolved":
        publish({ approvals: state.approvals.filter(item => item.id !== event.id) });
        break;
      case "start":
        if (event.role === "user") interrupted = false;
        publish({ messages: [...state.messages, event] });
        break;
      case "delta": {
        const last = state.messages.at(-1);
        if (last) publish({ messages: [...state.messages.slice(0, -1), { ...last, text: last.text + event.text }] });
        speak(event.text);
        break;
      }
      case "finish":
        if (event.reason === "error" || event.reason === "aborted") {
          silence();
          publish({ notice: event.reason === "error" ? "Request failed. Check the host." : "Cancelled." });
        } else speak("", true);
        break;
      case "tool": publish({ tools: [...state.tools, { ...event, status: "running" }] }); break;
      case "result":
        publish({ tools: state.tools.map(tool => tool.id === event.id ?
          { ...tool, status: event.failed ? "failed" : "done", change: event.change } : tool) });
        break;
      case "revoked": close(); break;
    }
  }
  async function stream() {
    if (ticket) {
      const response = await request("pair", undefined, ticket);
      if (!response.ok) throw new Error("Pairing failed");
      access = await response.text();
      sessionStorage.setItem("dots.rc", access);
    }
    if (!access) throw new Error("No pairing");
    while (!closed) {
      try {
        const response = await request("events");
        if (response.status === 403) return close();
        if (!response.ok) throw new Error("Stream unavailable");
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        while (!closed) {
          const timeout = setTimeout(() => reader.cancel(), 15000);
          const { done, value } = await reader.read().finally(() => clearTimeout(timeout));
          if (done) break;
          const lines = (buffer + value).split("\n");
          buffer = lines.pop();
          for (const line of lines) receive(JSON.parse(line));
        }
      } catch {
        if (closed) return;
      }
      if (closed) return;
      stopLive();
      publish({ connected: false, approvals: [], notice: "Connection lost. Microphone off." });
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  window.addEventListener("pagehide", stopLive);
  stream().catch(() => {
    if (closed) return;
    close();
    publish({ notice: "Open a fresh pairing link from the host." });
  });
  return {
    listen, stopLive, cancel, act,
    dispose: () => close(false),
    async alerts() {
      publish({ alerts: !state.alerts, title: "dots.code" });
      if (!state.alerts) return;
      if (window.Notification?.permission === "default") await Notification.requestPermission();
      if (window.Notification?.permission !== "granted") publish({ notice: "Alerts will appear in the tab title." });
    },
  };
}
