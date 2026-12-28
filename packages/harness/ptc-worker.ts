import { once } from "node:events";
import { parentPort, workerData } from "node:worker_threads";
import variant from "@jitl/quickjs-singlefile-mjs-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";

async function run() {
  const { code, storage, names, deadline } = workerData;
  const module = await newQuickJSWASMModuleFromVariant(variant);
  const vm = module.newContext();
  vm.runtime.setMemoryLimit(16 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => Date.now() > deadline);
  function evaluate(source: string) {
    const value = vm.unwrapResult(vm.evalCode(source));
    try { return vm.getString(value); } finally { value.dispose(); }
  }
  try {
    // Only JSON crosses the VM boundary. The guest never receives a host object.
    evaluate(`
      const data = new Map(Object.entries(JSON.parse(${JSON.stringify(storage)})));
      const store = (key, value) => { data.set(key, value); };
      const load = key => data.get(key);
      const requests = [], waits = [];
      const tools = Object.fromEntries(${JSON.stringify(names)}.map(name =>
        [name, args => new Promise((resolve, reject) => {
          requests.push({ name, args });
          waits.push({resolve, reject});
        })]));
      let done = false, answer, failure;
      (async () => {
        ${code}
      })().then(value => { answer = value; done = true; },
        error => { failure = String(error); done = true; });
      ""
    `);
    while (true) {
      if (Date.now() > deadline) throw new Error("Program timed out.");
      vm.unwrapResult(vm.runtime.executePendingJobs(128));
      const batch = JSON.parse(evaluate("JSON.stringify(requests.splice(0))"));
      if (!Array.isArray(batch) || batch.length > 32) throw new Error("Invalid or excessive tool calls.");
      if (!batch.length) {
        if (vm.runtime.hasPendingJob()) continue;
        if (evaluate("String(done)") !== "true") throw new Error("Unresolved promise.");
        const output = JSON.parse(evaluate("JSON.stringify({answer, failure, data:Object.fromEntries(data)})"));
        if (output.failure !== undefined) throw new Error(String(output.failure));
        const next = JSON.stringify(output.data ?? {});
        const text = JSON.stringify(output.answer ?? null);
        if (next.length > 262144 || text.length > 65536) throw new Error("Program result or storage too large.");
        return { storage: next, text };
      }
      parentPort!.postMessage({ batch });
      const [replies] = await once(parentPort!, "message");
      evaluate(`
        for (const reply of JSON.parse(${JSON.stringify(JSON.stringify(replies))})) {
          const wait = waits.shift();
          if (reply.error !== undefined) wait.reject(new Error(reply.error));
          else wait.resolve(reply.value);
        }
        ""
      `);
    }
  } finally {
    vm.dispose();
  }
}

void run().then(
  output => parentPort!.postMessage(output),
  error => parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) }),
);
