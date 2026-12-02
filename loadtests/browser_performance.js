// Встав цей код у консоль DevTools обох вкладок одного тестового документа.
(() => {
  const paragraphList = document.querySelector("#paragraph-list");
  const toolbar = document.querySelector(".format-toolbar");
  const documentId = new URL(location.href).searchParams.get("id");
  if (!paragraphList || !toolbar || !documentId) {
    throw new Error(
      "Відкрий актуальну сторінку документа NoteLy перед запуском вимірювача.",
    );
  }
  if (window.__notelyPerf) {
    throw new Error("Вимірювач NoteLy вже запущено в цій вкладці.");
  }

  const clientId = crypto.randomUUID();
  const channel = new BroadcastChannel(`notely-perf:${documentId}`);
  const samples = {
    localFormat: [],
    remoteText: [],
    remoteFormat: [],
  };
  const remoteStarts = new Map();
  const sourceInflight = new Map();
  const sourceSamples = new Map();
  const textValues = new Map();
  const timers = new Set();
  let localFormatPending = null;
  let nextSample = 0;

  function toRelativeTime(timestamp) {
    const now = performance.now();
    return timestamp > now + 60_000
      ? timestamp - performance.timeOrigin
      : timestamp;
  }

  function sampleId() {
    nextSample += 1;
    return `${clientId}:${nextSample}`;
  }

  function startKey(kind, paragraphId) {
    return `${kind}:${paragraphId}`;
  }

  function enqueueRemoteStart(message) {
    const key = startKey(message.kind, message.paragraphId);
    const queue = remoteStarts.get(key) ?? [];
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      const current = remoteStarts.get(key) ?? [];
      const remaining = current.filter((item) => item.sampleId !== message.sampleId);
      if (remaining.length === 0) {
        remoteStarts.delete(key);
      } else {
        remoteStarts.set(key, remaining);
      }
    }, 15_000);
    timers.add(timer);
    queue.push({ ...message, timer });
    remoteStarts.set(key, queue);
  }

  function takeRemoteStart(kind, paragraphId) {
    const key = startKey(kind, paragraphId);
    const queue = remoteStarts.get(key);
    const message = queue?.shift();
    if (message) {
      window.clearTimeout(message.timer);
      timers.delete(message.timer);
    }
    if (queue?.length === 0) {
      remoteStarts.delete(key);
    }
    return message;
  }

  function finishSample(name, startedAt, id) {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const endedAt = performance.timeOrigin + performance.now();
        const duration = endedAt - startedAt;
        samples[name].push(duration);
        if (id) {
          channel.postMessage({
            type: "sample-finished",
            clientId,
            sampleId: id,
          });
        }
        if (name === "localFormat" && samples.localFormat.length === 50) {
          report();
        }
      });
    });
  }

  function broadcastStart(kind, paragraphId, event) {
    const key = startKey(kind, paragraphId);
    if (sourceInflight.has(key)) {
      return;
    }
    const id = sampleId();
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      sourceInflight.delete(key);
      sourceSamples.delete(id);
    }, 15_000);
    timers.add(timer);
    sourceInflight.set(key, { sampleId: id, timer });
    sourceSamples.set(id, key);
    channel.postMessage({
      type: "sample-started",
      clientId,
      sampleId: id,
      kind,
      paragraphId,
      startedAt: performance.timeOrigin + toRelativeTime(event.timeStamp),
    });
  }

  function onToolbarClick(event) {
    if (!(event.target instanceof Element) || !event.isTrusted) {
      return;
    }
    const button = event.target.closest("button[data-format]");
    const textarea = document.activeElement;
    if (
      !button ||
      button.disabled ||
      !(textarea instanceof HTMLTextAreaElement) ||
      !textarea.matches("textarea[data-paragraph-id]")
    ) {
      return;
    }

    const article = textarea.closest(".document-paragraph[data-paragraph-id]");
    if (!article || localFormatPending) {
      return;
    }
    const paragraphId = Number(article.dataset.paragraphId);
    const start = performance.timeOrigin + toRelativeTime(event.timeStamp);
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      if (localFormatPending?.paragraphId === paragraphId) {
        localFormatPending = null;
        console.warn("Форматування не змінило DOM; вимір пропущено.");
      }
    }, 10_000);
    timers.add(timer);
    localFormatPending = {
      paragraphId,
      before: article.dataset.formatType,
      startedAt: start,
      timer,
    };
    broadcastStart("format", paragraphId, event);
  }

  function onInput(event) {
    if (!(event.target instanceof HTMLTextAreaElement)) {
      return;
    }
    const textarea = event.target;
    const paragraphId = Number(textarea.dataset.paragraphId);
    if (!Number.isSafeInteger(paragraphId)) {
      return;
    }
    textValues.set(paragraphId, textarea.value);
    if (event.isTrusted) {
      broadcastStart("text", paragraphId, event);
    }
  }

  function onChannelMessage(event) {
    const message = event.data;
    if (!message || message.clientId === clientId) {
      return;
    }
    if (message.type === "sample-started") {
      enqueueRemoteStart(message);
    } else if (message.type === "sample-finished") {
      const key = sourceSamples.get(message.sampleId);
      const pending = key ? sourceInflight.get(key) : null;
      if (pending?.sampleId === message.sampleId) {
        window.clearTimeout(pending.timer);
        timers.delete(pending.timer);
        sourceInflight.delete(key);
      }
      sourceSamples.delete(message.sampleId);
    }
  }

  function onParagraphMutations(records) {
    for (const record of records) {
      if (record.attributeName !== "data-format-type") {
        continue;
      }
      const article = record.target;
      const paragraphId = Number(article.dataset.paragraphId);
      if (!Number.isSafeInteger(paragraphId) || record.oldValue === article.dataset.formatType) {
        continue;
      }

      if (
        localFormatPending?.paragraphId === paragraphId &&
        localFormatPending.before === record.oldValue
      ) {
        const pending = localFormatPending;
        localFormatPending = null;
        window.clearTimeout(pending.timer);
        timers.delete(pending.timer);
        finishSample("localFormat", pending.startedAt);
      }

      const remote = takeRemoteStart("format", paragraphId);
      if (remote) {
        finishSample("remoteFormat", remote.startedAt, remote.sampleId);
      }
    }
  }

  const observer = new MutationObserver(onParagraphMutations);
  observer.observe(paragraphList, {
    subtree: true,
    attributes: true,
    attributeFilter: ["data-format-type"],
    attributeOldValue: true,
  });

  const pollTimer = window.setInterval(() => {
    for (const textarea of paragraphList.querySelectorAll(
      "textarea[data-paragraph-id]",
    )) {
      const paragraphId = Number(textarea.dataset.paragraphId);
      const previous = textValues.get(paragraphId);
      if (previous === undefined) {
        textValues.set(paragraphId, textarea.value);
      } else if (previous !== textarea.value) {
        textValues.set(paragraphId, textarea.value);
        const remote = takeRemoteStart("text", paragraphId);
        if (remote) {
          finishSample("remoteText", remote.startedAt, remote.sampleId);
        }
      }
    }
  }, 25);

  function percentile(values, proportion) {
    const sorted = [...values].sort((left, right) => left - right);
    return sorted.length
      ? sorted[Math.ceil(proportion * sorted.length) - 1]
      : null;
  }

  function summarize(name, values, threshold) {
    const maximum = values.length ? Math.max(...values) : null;
    return {
      metric: name,
      samples: values.length,
      medianMs: percentile(values, 0.5),
      p95Ms: percentile(values, 0.95),
      maxMs: maximum,
      thresholdMs: threshold ?? null,
      withinThreshold:
        threshold === undefined
          ? null
          : values.length >= 50 && maximum <= threshold,
    };
  }

  function report() {
    const results = [
      summarize("NFR-PERF-001: local format to rendered frame", samples.localFormat, 100),
      summarize("NFR-PERF-006: remote paragraph.updated to DOM", samples.remoteText),
      summarize("NFR-PERF-006: remote document.changed/REST refresh to DOM", samples.remoteFormat),
    ];
    console.table(results);
    if (samples.localFormat.length < 50) {
      console.info(
        `Для NFR-PERF-001 потрібні щонайменше 50 дій; зібрано ${samples.localFormat.length}.`,
      );
    }
    console.info(
      "NFR-PERF-006 тут вимірюється між двома вкладками одного документа; це не перевірка навантаження на 10 редакторів.",
    );
    console.info(
      "Зміни тексту в другій вкладці виявляються опитуванням кожні 25 мс; цей інтервал входить у похибку виміру.",
    );
    return results;
  }

  function stop() {
    observer.disconnect();
    window.clearInterval(pollTimer);
    for (const timer of timers) {
      window.clearTimeout(timer);
    }
    channel.close();
    toolbar.removeEventListener("click", onToolbarClick, true);
    paragraphList.removeEventListener("input", onInput, true);
    delete window.__notelyPerf;
  }

  toolbar.addEventListener("click", onToolbarClick, true);
  paragraphList.addEventListener("input", onInput, true);
  channel.addEventListener("message", onChannelMessage);
  window.__notelyPerf = { report, samples, stop };
  console.info(
    "Вимірювач запущено. Для NFR-PERF-006 запусти його в обох вкладках документа; отримувач має лишатися без локальних змін.",
  );
})();

// File created with Copilot assistance and reviewed by Olha Bidochka
