// =====================================================================
// STORY KERNEL – Fast Food Restaurant Mini-OS Simulator
// ---------------------------------------------------------------------
// HOW THIS FILE IS ORGANISED (read top to bottom):
//   1. Helpers & global variables
//   2. Data builders      (processes, threads, the starting "state")
//   3. Kernel helpers     (logging, user/kernel mode, history)
//   4. Scheduler          (ready queue, FCFS / SJF / RR / Priority)
//   5. I/O devices        (Grill, Fryer, Drink Station)
//   6. The simulation tick (what happens in ONE time unit)
//   7. System calls       (create/terminate process, create/join thread, I/O, yield)
//   8. Deadlock lab       (two cooks, two tools  -> answers Q6)
//   9. Benchmark          (4 algorithms x 3 workloads -> documentation data)
//  10. Rendering          (drawing everything on the page, OS view / Story view)
//  11. Button wiring      (connecting buttons to functions)
//  12. Boot               (what runs when the page loads -> answers Q1)
//
// BIG IDEA: all the data lives in ONE object called `state`.
// Functions change `state`, then `render()` redraws the page from it.
// Because everything is in `state`, copying it gives us the Time Machine.
// =====================================================================


// ---------------------------------------------------------------------
// 1. HELPERS & GLOBAL VARIABLES
// ---------------------------------------------------------------------

// Shortcut: $("clock") means document.getElementById("clock").
const $ = (id) => document.getElementById(id);

// Stops user text (like an order name) from being treated as HTML code.
// Example: "<b>" becomes "&lt;b&gt;" so it is displayed, not executed.
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

// Global variables (`let` = can be changed later).
let state;          // the ENTIRE simulation (time, processes, queues, logs ...)
let history = [];   // saved copies of `state`, one per time unit (Time Machine)
let timer = null;   // id of the setInterval that auto-runs the simulation
let nextPid = 1;    // next free Process ID
let nextTid = 1;    // next free Thread ID

// Q5 ANSWER: the simulation never uses a long blocking loop.
// start() uses setInterval to run ONE small tick every 850 ms, so the
// browser gets time to repaint between ticks and the page never freezes.


// ---------------------------------------------------------------------
// 2. DATA BUILDERS
// ---------------------------------------------------------------------

// Creates one PROCESS (= one customer order). This object is the PCB
// (Process Control Block). Every process in the simulator comes from here.
function makeProcess(name, arrival, burst, priority, parent = null,
                     ioAfter = null, ioBurst = 2, ioDevice = "Grill") {
  const pid = nextPid++;                       // take the next PID, then add 1
  return {
    pid, name, arrival, burst,                 // identity + schedule info
    remaining: burst,                          // CPU time still needed
    priority,                                  // lower number = more important
    parent,                                    // PID of the parent (null = no parent)
    // 5-state life cycle: New -> Ready -> Running -> Waiting -> Terminated
    state: arrival === 0 ? "Ready" : "New",
    startTime: null,                           // when it first got the CPU
    finishTime: null,                          // when it terminated
    waiting: 0,                                // time spent Ready but not running
    response: null,                            // first CPU time minus arrival
    registers: { PC: 0, ACC: 0, IR: "WAIT", SP: 1000 }, // simulated CPU registers
    threads: [],                               // the TCBs of this process
    // --- I/O burst settings ---
    ioUntil: 0,                                // time when its I/O will finish
    ioAfter: ioAfter === null ? Math.max(1, Math.floor(burst / 2)) : ioAfter, // CPU units before I/O
    ioBurst,                                   // how long the I/O lasts
    ioDevice,                                  // which device it needs
    cpuSinceIO: 0,                             // CPU units used since last I/O
    ioStatus: "Not requested",
    ioUsed: false                              // each process does I/O only once
  };
}

// Creates one THREAD (= one kitchen worker) inside a process. This is the TCB.
// Threads of the same process SHARE order details but each has a PRIVATE stack.
function makeThread(process, name = "Kitchen worker") {
  const tid = nextTid++;
  const thread = {
    tid, pid: process.pid, name,
    state: "Ready",
    shared: "Order details / inventory",       // SHARED with sibling threads
    private: `Stack T${tid}`                   // PRIVATE to this thread only
  };
  process.threads.push(thread);                // add the thread to its process
  return thread;
}

// Creates the deadlock lab: 2 cooks (A, B) and 2 locks (Tongs, Basket).
function newDeadlockLab() {
  return {
    locks: { Tongs: { owner: null }, Basket: { owner: null } }, // who holds each lock
    wants: { A: null, B: null },                                // which lock each cook waits for
    found: false                                                // true when deadlock detected
  };
}

// Builds a complete fresh `state` from a list of processes.
// Used by the normal reset AND by the benchmark (so both start identically).
function buildState(processes, algorithm, quantum) {
  return {
    time: 0,                                   // simulation clock
    processes,                                 // all PCBs
    running: null,                             // the process using the CPU now
    ready: processes.filter(p => p.arrival === 0).map(p => p.pid), // ready queue (PIDs)
    gantt: [],                                 // one entry per time unit
    switches: 0,                               // number of context switches
    lastPid: null,                             // who ran last (to detect a switch)
    logs: [],                                  // kernel log messages
    paused: true,
    quantumLeft: quantum,                      // Round Robin: units left in this turn
    pendingRequeue: null,                      // RR: process waiting to rejoin the queue
    ioDevices: {                               // each device serves ONE order at a time
      "Grill":         { busyPid: null, until: 0, queue: [] },
      "Fryer":         { busyPid: null, until: 0, queue: [] },
      "Drink Station": { busyPid: null, until: 0, queue: [] }
    },
    deadlock: newDeadlockLab(),
    mode: "USER",                              // "USER" or "KERNEL"
    modeReason: "Waiting for user programs",   // why we are in that mode
    switchedNow: false,                        // did a context switch happen this tick?
    algorithm, quantum,
    nextPid, nextTid,                          // saved so the Time Machine can restore them
    why: "Simulation is ready. Choose an algorithm and press Start or Step."
  };
}

// The starting state: three sample orders, using the dropdown choices.
function initialState() {
  nextPid = 1;                                 // restart numbering
  nextTid = 1;
  const processes = [
    //          name            arr burst prio parent ioAfter ioBurst device
    makeProcess("Burger Combo",  0,  5,   2,  null,  2,      2,     "Grill"),
    makeProcess("Chicken Meal",  1,  4,   1,  null,  2,      2,     "Fryer"),
    makeProcess("Fries & Soda",  2,  3,   3,  null,  2,      2,     "Drink Station")
  ];
  processes.forEach(p => makeThread(p));       // every order starts with 1 worker
  const quantum = Math.max(1, Number($("quantum").value) || 1);
  return buildState(processes, $("algorithm").value, quantum);
}


// ---------------------------------------------------------------------
// 3. KERNEL HELPERS (log, mode, history, state changes)
// ---------------------------------------------------------------------

// Writes one line into the kernel log (newest first, max 60 lines).
function log(message) {
  state.logs.unshift({ time: state.time, message });
  state.logs = state.logs.slice(0, 60);
}

// Switch to KERNEL MODE. We call this whenever the OS itself is working:
// system calls, context switches, I/O completion, process exit.
// The badge stays "KERNEL" until the next tick starts (see tick()).
function kernel(reason) {
  state.mode = "KERNEL";
  state.modeReason = reason;
}

// Returns a deep copy of `state` (JSON trick: object -> text -> new object).
function snapshot() {
  state.nextPid = nextPid;                     // remember the ID counters too
  state.nextTid = nextTid;
  return JSON.parse(JSON.stringify(state));
}

// Saves the current state for the Time Machine (keeps the newest 300).
function saveHistory() {
  history.push(snapshot());
  if (history.length > 300) history.shift();   // drop the oldest one
  $("rewindSlider").max = Math.max(0, history.length - 1);
  $("rewindSlider").value = history.length - 1;
  $("rewindLabel").textContent = `Time ${state.time}`;
}

// Changes a process state and updates its threads to match.
// A thread that already finished (joined) is never revived.
function setState(p, newState) {
  if (p.state === newState) return;            // nothing to change
  p.state = newState;
  p.threads.forEach(t => {
    if (t.state !== "Terminated") t.state = newState;
  });
}

// All processes that are not finished yet.
function activeProcesses() {
  return state.processes.filter(p => p.state !== "Terminated");
}

// Frees EVERYTHING a process owns, so nothing is left behind.
// Q2 ANSWER: this is how we avoid "memory leaks" / state corruption:
// the process leaves the queues, frees its I/O device, releases thread stacks.
function finishProcess(p) {
  if (p === state.running) state.running = null;
  setState(p, "Terminated");
  p.finishTime = state.time;
  p.registers.IR = "EXIT";
  removeFromReadyQueue(p);
  if (state.pendingRequeue === p.pid) state.pendingRequeue = null;
  // free the I/O device and remove p from every device queue
  Object.entries(state.ioDevices).forEach(([deviceName, device]) => {
    device.queue = device.queue.filter(pid => pid !== p.pid);
    if (device.busyPid === p.pid) {
      device.busyPid = null;
      device.until = 0;
      startNextIODevice(deviceName);           // let the next waiting order use it
    }
  });
  // release each thread's private stack
  p.threads.forEach(t => {
    t.state = "Terminated";
    t.private = `Stack T${t.tid} (released)`;
  });
}


// ---------------------------------------------------------------------
// 4. SCHEDULER
// ---------------------------------------------------------------------

// Which processes can the CPU pick right now?
function readyList() {
  if (state.algorithm === "RR") {
    // Round Robin keeps its own queue order (first in, first out).
    return state.ready
      .map(pid => state.processes.find(p => p.pid === pid))
      .filter(p => p && p.state === "Ready" && p.arrival <= state.time);
  }
  // Other algorithms: every Ready process that has already arrived.
  return state.processes.filter(p => p.state === "Ready" && p.arrival <= state.time);
}

// Adds a process to the back of the RR queue (no duplicates).
function enqueueReady(p) {
  if (p.state === "Ready" && !state.ready.includes(p.pid)) state.ready.push(p.pid);
}

// Removes a process from the RR queue.
function removeFromReadyQueue(p) {
  state.ready = state.ready.filter(pid => pid !== p.pid);
}

// RR: a process whose quantum expired rejoins the queue on the NEXT tick,
// so processes that arrived meanwhile line up in front of it (fair).
function flushPendingRequeue() {
  if (state.pendingRequeue === null) return;
  const process = state.processes.find(p => p.pid === state.pendingRequeue);
  state.pendingRequeue = null;
  if (process && process.state === "Ready") enqueueReady(process);
}

// Sorts the ready list according to the chosen algorithm.
// `a.x - b.x` sorts small -> large. `||` means "if tie, compare the next thing".
function sortReady(list) {
  const alg = state.algorithm;
  if (alg === "RR") return list;               // RR order = queue order
  if (alg === "SJF")                           // shortest remaining time first
    return list.sort((a, b) => a.remaining - b.remaining || a.arrival - b.arrival || a.pid - b.pid);
  if (alg === "PRIORITY")                      // smallest priority number first
    return list.sort((a, b) => a.priority - b.priority || a.arrival - b.arrival || a.pid - b.pid);
  // FCFS: earliest arrival first
  return list.sort((a, b) => a.arrival - b.arrival || a.pid - b.pid);
}

// Picks the next process and explains WHY (this text feeds the "Why?" box).
function chooseProcess() {
  const ready = state.algorithm === "RR" ? readyList() : sortReady(readyList());
  if (!ready.length) return null;              // nobody is ready -> CPU idle
  const chosen = ready.shift();                // first one in the list wins
  if (state.algorithm === "RR") removeFromReadyQueue(chosen);

  let reason = "";
  if (state.algorithm === "FCFS") reason = "FCFS selects the ready order that arrived earliest.";
  if (state.algorithm === "SJF") reason = "SJF selects the ready order with the shortest remaining CPU burst.";
  if (state.algorithm === "RR") reason = "Round Robin selects the next order in the ready queue and gives it a time quantum.";
  if (state.algorithm === "PRIORITY") reason = "Priority scheduling selects the ready order with the smallest priority number.";
  return { chosen, reason };
}

// Decides who runs this tick. Does a CONTEXT SWITCH when the CPU changes owner.
function scheduleIfNeeded() {
  // Priority is preemptive: a more important order may kick out the running one.
  if (state.running && state.algorithm === "PRIORITY") {
    const best = sortReady(readyList())[0];
    if (best && best.priority < state.running.priority) {
      const old = state.running;
      setState(old, "Ready");
      state.running = null;
      kernel("preempting a lower-priority process");
      log(`Preemption: higher-priority process ${best.pid} moved ahead of ${old.pid}.`);
    }
  }

  if (!state.running) {                        // CPU is free -> pick someone
    const result = chooseProcess();
    if (!result) return;
    const p = result.chosen;

    // CONTEXT SWITCH = the CPU changes from one process to a different one.
    if (state.lastPid !== null && state.lastPid !== p.pid) {
      state.switches++;
      state.switchedNow = true;                // so the Gantt block shows a ⇄ marker
    }
    state.lastPid = p.pid;
    state.running = p;
    setState(p, "Running");
    if (p.startTime === null) {                // first time on the CPU
      p.startTime = state.time;
      p.response = state.time - p.arrival;
    }
    state.quantumLeft = state.quantum;         // fresh time slice (used by RR)
    state.why = `${result.reason} Selected: ${p.name} (PID ${p.pid}).`;
    p.registers.IR = "CPU EXECUTE";
    kernel("context switch (dispatcher)");
    log(`Context switch → ${p.name} (PID ${p.pid}) is now running. ${result.reason}`);
  }
}


// ---------------------------------------------------------------------
// 5. I/O DEVICES
// ---------------------------------------------------------------------

// If a device is free, start the next order waiting in its queue.
function startNextIODevice(deviceName) {
  const device = state.ioDevices[deviceName];
  if (!device || device.busyPid !== null) return;   // device is busy
  while (device.queue.length > 0) {
    const pid = device.queue.shift();                // first in line
    const process = state.processes.find(p => p.pid === pid);
    if (!process || process.state !== "Waiting") continue; // skip stale entries
    device.busyPid = process.pid;
    device.until = state.time + process.ioBurst;
    process.ioUntil = device.until;
    process.ioStatus = "Using";
    log(`${deviceName} started I/O for ${process.name} (PID ${process.pid}); completion at time ${device.until}.`);
    break;
  }
}

// Finishes any I/O whose time is up. The order goes Waiting -> Ready.
function releaseIODeviceWork() {
  Object.entries(state.ioDevices).forEach(([deviceName, device]) => {
    if (device.busyPid !== null && device.until <= state.time) {
      const process = state.processes.find(p => p.pid === device.busyPid);
      device.busyPid = null;
      device.until = 0;
      if (process && process.state === "Waiting") {
        process.ioStatus = "Complete";
        process.registers.IR = "I/O COMPLETE";
        setState(process, "Ready");
        enqueueReady(process);
        kernel("I/O completion interrupt");
        log(`I/O completed for ${process.name} (PID ${process.pid}) on ${deviceName}; returned to the ready queue.`);
      }
    }
    startNextIODevice(deviceName);             // free device -> serve next in queue
  });
}

// Sends a process to its device (Running/Ready -> Waiting).
// If the device is busy, the process waits in that device's queue.
function requestIODevice(process, automatic = false) {
  if (!process || process.state === "Terminated" || process.ioUsed) return false;
  if (process.state === "New") {
    log(`I/O request ignored: ${process.name} has not arrived yet.`);
    return false;
  }
  const deviceName = state.ioDevices[process.ioDevice] ? process.ioDevice : "Grill";
  removeFromReadyQueue(process);
  if (process === state.running) state.running = null;   // CPU becomes free

  setState(process, "Waiting");
  process.ioUsed = true;                       // only one I/O burst per process
  process.ioStatus = "Queued";
  process.registers.IR = "I/O REQUEST";
  process.cpuSinceIO = 0;
  kernel("I/O request system call");

  const device = state.ioDevices[deviceName];
  if (device.busyPid === null) {               // device free -> use it now
    device.busyPid = process.pid;
    device.until = state.time + process.ioBurst;
    process.ioUntil = device.until;
    process.ioStatus = "Using";
    log(`${automatic ? "Automatic" : "Manual"} I/O request: ${process.name} (PID ${process.pid}) is using ${deviceName} until time ${device.until}.`);
  } else {                                     // device busy -> wait in line
    device.queue.push(process.pid);
    log(`${automatic ? "Automatic" : "Manual"} I/O request: ${process.name} (PID ${process.pid}) queued for ${deviceName}.`);
  }
  state.why = `${process.name} requested ${process.ioBurst} time unit(s) of I/O on ${deviceName} and moved to Waiting.`;
  return true;
}


// ---------------------------------------------------------------------
// 6. THE SIMULATION TICK (ONE time unit)
// ---------------------------------------------------------------------

// New orders whose arrival time has come: New -> Ready.
function releaseArrivals() {
  state.processes.forEach(p => {
    if (p.state === "New" && p.arrival <= state.time) {
      setState(p, "Ready");
      enqueueReady(p);
      log(`Process ${p.pid} (${p.name}) arrived and entered the ready queue.`);
    }
  });
}

// The core logic of one time unit. It does NOT draw anything, so the
// benchmark can reuse it. oneStep() below adds saving + drawing.
function tick() {
  state.mode = "USER";                         // back to user mode at the start of a tick
  state.modeReason = "Running user code";
  state.switchedNow = false;

  releaseIODeviceWork();                       // 1) finish I/O
  releaseArrivals();                           // 2) admit new orders
  flushPendingRequeue();                       // 3) RR requeue
  scheduleIfNeeded();                          // 4) choose who runs

  const current = state.running;
  if (!current) {                              // nobody ready -> CPU idle
    state.gantt.push({ time: state.time, pid: null, name: "IDLE", type: "idle", switched: false,
      why: "No process was ready, so the CPU remained idle for this time unit." });
    state.time++;
    log("CPU idle: no ready process.");
    return;
  }

  // ---- run the chosen process for 1 time unit ----
  current.remaining--;
  current.cpuSinceIO++;
  current.registers.PC++;                      // program counter moves forward
  current.registers.ACC += 1;
  state.gantt.push({ time: state.time, pid: current.pid, name: current.name,
    type: "run", switched: state.switchedNow, why: state.why });
  state.time++;
  // Everyone who is Ready but did not get the CPU waited one more unit.
  state.processes.forEach(p => { if (p.state === "Ready") p.waiting++; });

  // ---- what happens at the end of this unit? (only ONE of these) ----
  if (current.remaining <= 0) {                // (a) finished all CPU work
    current.remaining = 0;
    finishProcess(current);
    kernel("exit system call");
    log(`Process ${current.pid} (${current.name}) finished. Exit system call completed.`);
    state.why = `${current.name} completed its ${current.burst}-unit CPU burst and was terminated.`;
  } else if (!current.ioUsed && current.ioAfter > 0 && current.cpuSinceIO >= current.ioAfter) {
    requestIODevice(current, true);            // (b) time for its I/O burst
  } else if (state.algorithm === "RR" && --state.quantumLeft <= 0) {
    // (c) Round Robin: quantum used up -> back to the line (context switch next tick)
    setState(current, "Ready");
    state.running = null;
    state.pendingRequeue = current.pid;
    kernel("timer interrupt (quantum expired)");
    log(`Time quantum expired for ${current.name}; it returned to the ready queue.`);
    state.why = "Round Robin moves the running process to the back of the ready queue when its quantum expires.";
  }
}

// One full step as the user sees it: logic + save for Time Machine + redraw.
function oneStep() {
  if (activeProcesses().length === 0) return;
  tick();
  saveHistory();
  render();
}

// Start button: run oneStep() every 850 ms until all orders are done.
function start() {
  if (timer) return;                           // already running
  state.paused = false;
  timer = setInterval(() => {
    if (activeProcesses().length === 0) { pause(); return; }
    oneStep();
  }, 850);
}

// Pause button: stop the repeating timer.
function pause() {
  if (timer) clearInterval(timer);
  timer = null;
  state.paused = true;
}


// ---------------------------------------------------------------------
// 7. SYSTEM CALLS (user program asks the kernel for a service)
// ---------------------------------------------------------------------

// Which process is selected in the dropdown?
function selectedProcess() {
  const pid = Number($("processSelect").value);
  return state.processes.find(p => p.pid === pid);
}

// create_process()
function addProcess(name, arrival, burst, priority, parent = null,
                    ioAfter = null, ioBurst = 2, ioDevice = "Grill") {
  const p = makeProcess(name, arrival, burst, priority, parent, ioAfter, ioBurst, ioDevice);
  makeThread(p);                               // every process gets a main thread
  state.processes.push(p);
  kernel("create_process system call");
  log(`System call: create_process() → PID ${p.pid} (${p.name}) created.`);
  if (p.arrival <= state.time) {               // already arrived -> Ready now
    setState(p, "Ready");
    enqueueReady(p);
  }
  render();
}

// create_process() with a parent  (parent–child relationship)
function createChild(p) {
  if (!p || p.state === "Terminated") return;
  addProcess(`${p.name} - add-on`, state.time, 2, p.priority, p.pid, 1, 1, "Grill");
  log(`Parent-child relationship: new process is a child of PID ${p.pid}.`);
}

// terminate_process()
function terminate(p) {
  if (!p || p.state === "Terminated") return;
  kernel("terminate_process system call");
  finishProcess(p);                            // frees queues, devices, stacks
  p.registers.IR = "TERMINATE";
  log(`System call: terminate_process(PID ${p.pid}).`);
  render();
}

// create_thread()
function createThread(p) {
  if (!p || p.state === "Terminated") return;
  const t = makeThread(p, `Worker ${p.threads.length + 1}`);
  kernel("create_thread system call");
  log(`System call: create_thread() → TID ${t.tid} joined process ${p.pid}. Shared: ${t.shared}; private: ${t.private}.`);
  render();
}

// join_thread(): the main thread (first one) waits for a worker to finish,
// then the kernel releases that worker's private stack.
// (In this simplified model a worker finishes as soon as it is joined.)
function joinThread(p) {
  if (!p || p.state === "Terminated") return;
  kernel("join_thread system call");
  const worker = p.threads.slice(1).find(t => t.state !== "Terminated"); // skip main thread
  if (!worker) {
    log(`System call: join_thread() → process ${p.pid} has no worker thread to join.`);
  } else {
    worker.state = "Terminated";
    worker.private = `Stack T${worker.tid} (released)`;
    log(`System call: join_thread() → main thread of PID ${p.pid} waited for TID ${worker.tid}; its stack was released.`);
  }
  render();
}

// I/O request button
function doIO(p) {
  if (!p || p.state === "Terminated") return;
  if (p.ioUsed) {
    log(`I/O request ignored: ${p.name} has already completed or requested its configured I/O burst.`);
  } else {
    requestIODevice(p, false);
  }
  render();
}

// yield(): the running process gives up the CPU voluntarily.
function yieldCPU(p) {
  if (!p || p !== state.running) {
    log("Yield ignored: selected process is not currently running.");
    render();
    return;
  }
  setState(p, "Ready");
  state.running = null;
  enqueueReady(p);
  p.registers.IR = "YIELD";
  kernel("yield system call");
  log(`System call: yield() → PID ${p.pid} voluntarily released the CPU.`);
  state.why = `${p.name} called yield(), allowing another ready order to use the CPU.`;
  render();
}

// Scheduling numbers for one finished process.
function metrics(p) {
  if (p.finishTime === null) return null;      // not finished yet
  return {
    waiting: p.waiting,
    turnaround: p.finishTime - p.arrival,      // total time in the system
    response: p.response === null ? "—" : p.response
  };
}


// ---------------------------------------------------------------------
// 8. DEADLOCK LAB (Q6 ANSWER)
// ---------------------------------------------------------------------
// Two cooks, two tools. Deadlock happens when each cook holds one tool and
// waits for the other:  A holds Tongs, wants Basket;  B holds Basket, wants Tongs.
// DETECTION: build a "wait-for" graph (cook -> owner of the tool it wants)
// and look for a cycle. A cycle means nobody can ever continue.

// A cook tries to take a lock.
function tryLock(cook, lock) {
  const dl = state.deadlock;
  const owner = dl.locks[lock].owner;
  kernel("lock system call");
  if (owner === null) {                        // free -> take it
    dl.locks[lock].owner = cook;
    if (dl.wants[cook] === lock) dl.wants[cook] = null;
    log(`Cook ${cook} acquired lock "${lock}".`);
  } else if (owner === cook) {
    log(`Cook ${cook} already holds "${lock}".`);
  } else {                                     // held by someone else -> blocked
    dl.wants[cook] = lock;
    log(`Cook ${cook} is BLOCKED: "${lock}" is held by Cook ${owner}.`);
  }
  detectDeadlock();
  render();
}

// Follows "who waits for whom". Returns true if it loops back to the start.
function detectDeadlock() {
  const dl = state.deadlock;
  const waitsFor = c => (dl.wants[c] ? dl.locks[dl.wants[c]].owner : null);
  dl.found = ["A", "B"].some(start => {
    const seen = new Set();
    let cur = waitsFor(start);
    while (cur && !seen.has(cur)) {
      if (cur === start) return true;          // cycle found!
      seen.add(cur);
      cur = waitsFor(cur);
    }
    return false;
  });
  if (dl.found) log("DEADLOCK DETECTED: Cook A and Cook B are waiting for each other forever.");
}

// Recovery: abort one cook (the "victim") so the other can continue.
function resolveDeadlock() {
  const dl = state.deadlock;
  if (!dl.found) return;
  kernel("deadlock recovery");
  Object.values(dl.locks).forEach(l => { if (l.owner === "B") l.owner = null; }); // B drops tools
  dl.wants.B = null;
  log("Deadlock recovery: Cook B was aborted and released its tools.");
  // Cook A's pending request can now succeed:
  if (dl.wants.A && dl.locks[dl.wants.A].owner === null) tryLock("A", dl.wants.A);
  detectDeadlock();
  render();
}


// ---------------------------------------------------------------------
// 9. BENCHMARK (4 algorithms x 3 workloads)
// ---------------------------------------------------------------------
// Each row: [name, arrival, cpuBurst, priority, cpuBeforeIO, ioBurst, device]
const WORKLOADS = {
  "CPU-heavy": [
    ["Big A", 0, 9, 2, 8, 1, "Grill"], ["Big B", 1, 7, 1, 6, 1, "Fryer"],
    ["Big C", 2, 8, 3, 7, 1, "Drink Station"], ["Big D", 3, 6, 2, 5, 1, "Grill"]
  ],
  "I/O-heavy": [
    ["Quick A", 0, 5, 2, 1, 4, "Grill"], ["Quick B", 0, 3, 1, 1, 3, "Fryer"],
    ["Quick C", 0, 6, 3, 2, 4, "Drink Station"], ["Quick D", 1, 2, 2, 1, 5, "Grill"],
    ["Quick E", 1, 4, 1, 1, 4, "Fryer"], ["Quick F", 2, 3, 3, 1, 3, "Drink Station"]
  ],
  "Balanced": [
    ["Mix A", 0, 6, 2, 3, 3, "Grill"], ["Mix B", 1, 4, 1, 2, 2, "Fryer"],
    ["Mix C", 2, 8, 3, 4, 2, "Drink Station"], ["Mix D", 3, 2, 2, 1, 2, "Grill"]
  ]
};

// Runs every algorithm on every workload (quantum = 2) and fills the table.
// It borrows the global `state`, then puts the real one back afterwards.
function runBenchmark() {
  const saved = { state, history, nextPid, nextTid };   // remember the real simulation
  let html = "";
  for (const [workloadName, list] of Object.entries(WORKLOADS)) {
    for (const alg of ["FCFS", "SJF", "RR", "PRIORITY"]) {
      nextPid = 1; nextTid = 1;
      const procs = list.map(w => {
        const p = makeProcess(w[0], w[1], w[2], w[3], null, w[4], w[5], w[6]);
        makeThread(p);
        return p;
      });
      state = buildState(procs, alg, 2);
      let guard = 0;                                    // safety: never loop forever
      while (activeProcesses().length && guard++ < 500) tick();
      const avg = key => (procs.reduce((s, p) => s + Number(metrics(p)[key]), 0) / procs.length).toFixed(2);
      html += `<tr><td>${workloadName}</td><td>${alg}</td><td>${avg("waiting")}</td>` +
              `<td>${avg("turnaround")}</td><td>${avg("response")}</td><td>${state.switches}</td></tr>`;
    }
  }
  ({ state, history, nextPid, nextTid } = saved);       // put the real simulation back
  $("benchRows").innerHTML = html;
  render();
}


// ---------------------------------------------------------------------
// 10. RENDERING (draw the page from `state`)
// ---------------------------------------------------------------------

// STORY VIEW dictionary: OS text  ->  restaurant text.
// The SAME simulation is shown; only the words change (Dual View).
const STORY_TERMS = {
  "Process Control Block (PCB)": "Order tickets",
  "PID / Order": "Order #", "State": "Order status", "Priority": "Rush level",
  "Arrival": "Order placed at", "CPU burst": "Cooking time",
  "Remaining": "Cooking left", "Parent": "Part of order",
  "Ready queue & CPU": "Waiting line & prep station", "Ready queue": "Waiting line",
  "Thread Control Blocks (TCB)": "Kitchen workers", "TID": "Worker #",
  "Process": "Order", "Thread state": "Worker status", "Resources": "Tools & trays",
  "Gantt chart": "Kitchen timeline", "I/O Devices": "Kitchen equipment",
  "Scheduling statistics": "Service-time report",
  "System calls & kernel log": "Manager commands & shift log",
  "PROCESS MANAGEMENT": "ORDER MANAGEMENT", "CPU SCHEDULER": "KITCHEN MANAGER",
  "KERNEL": "SHIFT MANAGER", "INPUT / OUTPUT MANAGEMENT": "EQUIPMENT MANAGEMENT",
  "＋ Create thread": "＋ Add worker", "Join thread": "Wait for worker",
  "I/O request": "Use equipment", "Yield CPU": "Let next order go",
  "Yield": "Let next order go", "Terminate": "Cancel order",
  "＋ Child process": "＋ Add-on item", "Create process": "Take new order"
};

// Story names for the 5 process states.
const STORY_STATES = {
  New: "Order placed", Ready: "Waiting in line", Running: "Being cooked",
  Waiting: "Waiting for equipment", Terminated: "Served"
};

const isStory = () => $("viewMode").value === "STORY";
const stateLabel = s => (isStory() ? STORY_STATES[s] : s);

// Swaps the visible words between OS terms and story terms.
function applySkin() {
  document.querySelectorAll("h2, h3, th, button, .eyebrow, .pill.kernel").forEach(el => {
    if (el.id === "modeBadge" || el.children.length) return;  // skip dynamic/complex elements
    if (!el.dataset.os) el.dataset.os = el.textContent.trim(); // remember the original OS text once
    const story = STORY_TERMS[el.dataset.os];
    if (story) el.textContent = isStory() ? story : el.dataset.os;
  });
}

// Redraws the whole page from `state`. Each block below draws one panel.
function render() {
  // --- top stats and clock ---
  $("clock").textContent = `Time: ${state.time}`;
  $("statTime").textContent = state.time;
  $("statRunning").textContent = state.running ? `P${state.running.pid}` : "None";
  $("statReady").textContent = readyList().length;
  $("statSwitches").textContent = state.switches;

  // --- CPU card ---
  $("cpuState").textContent = state.running ? (isStory() ? "COOKING" : "RUNNING") : (isStory() ? "FREE" : "IDLE");
  $("cpuName").textContent = state.running ? state.running.name : "No order running";
  $("cpuDescription").textContent = state.running
    ? `PID ${state.running.pid} • ${state.running.remaining} CPU units left`
    : "Waiting for a ready order.";

  // --- User / Kernel mode badge (stays in sync with system calls) ---
  const kmode = state.mode === "KERNEL";
  $("modeBadge").textContent = (kmode ? (isStory() ? "MANAGER MODE" : "KERNEL MODE")
                                      : (isStory() ? "STAFF MODE" : "USER MODE"));
  $("modeBadge").className = `pill ${kmode ? "kernel" : "user"}`;
  $("modeBadge").title = state.modeReason;     // hover to see why

  // --- Process table (PCBs) ---
  $("processRows").innerHTML = state.processes.map(p =>
    `<tr><td><strong>P${p.pid}</strong> <span class="story-name">${escapeHTML(p.name)}</span></td>` +
    `<td><span class="state ${p.state}">${stateLabel(p.state)}</span></td>` +
    `<td>${p.priority}</td><td>${p.arrival}</td><td>${p.burst}</td><td>${p.remaining}</td>` +
    `<td>${p.parent ? "P" + p.parent : "—"}</td></tr>`).join("");

  // --- Process dropdown (keep the user's selection if it still exists) ---
  const currentSelection = $("processSelect").value;
  $("processSelect").innerHTML = state.processes.map(p =>
    `<option value="${p.pid}">P${p.pid} - ${escapeHTML(p.name)}</option>`).join("");
  if (state.processes.some(p => String(p.pid) === currentSelection)) $("processSelect").value = currentSelection;

  // --- PCB details box (registers, I/O info, shared vs private resources) ---
  const s = selectedProcess();
  if (s) {
    $("pcbDetails").innerHTML =
      `<strong>PCB: PID ${s.pid} — ${escapeHTML(s.name)}</strong><br>` +
      `State: ${s.state} | Parent PID: ${s.parent ?? "None"}<br>` +
      `I/O device: ${escapeHTML(s.ioDevice)} | I/O status: ${escapeHTML(s.ioStatus)} | I/O until: ${s.ioUntil || "—"}<br>` +
      `CPU before I/O: ${s.ioAfter} | I/O burst: ${s.ioBurst} | CPU used since I/O: ${s.cpuSinceIO}<br>` +
      `Registers: PC=${s.registers.PC}, ACC=${s.registers.ACC}, IR=${s.registers.IR}, SP=${s.registers.SP}<br>` +
      `Threads: ${s.threads.length} | Shared resource: order ticket / food inventory | Private resources: each thread's own stack`;
  }

  // --- Ready queue ---
  $("readyQueue").innerHTML = sortReady(readyList())
    .map(p => `<span class="queue-item">P${p.pid} · ${escapeHTML(p.name)}</span>`).join("")
    || '<span class="muted">No waiting orders</span>';

  // --- Thread table (TCBs) ---
  $("threadRows").innerHTML = state.processes.flatMap(p => p.threads.map(t =>
    `<tr><td>T${t.tid}</td><td>P${p.pid}</td><td>${stateLabel(t.state)}</td>` +
    `<td>Shared: ${t.shared}<br>Private: ${t.private}</td></tr>`)).join("");

  // --- Gantt chart (⇄ marks a context switch) ---
  $("gantt").innerHTML = state.gantt.map((g, i) =>
    `<button class="gantt-block ${g.type}" data-index="${i}" title="Time ${g.time}">` +
    `<strong>${g.type === "idle" ? "IDLE" : "P" + g.pid}${g.switched ? " <em>⇄</em>" : ""}</strong>` +
    `<small>t=${g.time}<br>${escapeHTML(g.name)}</small></button>`).join("")
    || '<span class="muted">The Gantt chart will appear when the simulation starts.</span>';
  // Clicking a block shows the "Why?" explanation of that decision.
  $("gantt").querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
    const g = state.gantt[Number(btn.dataset.index)];
    $("whyBox").innerHTML = `<strong>Why at time ${g.time}?</strong><p>${escapeHTML(g.why)}</p>`;
  }));

  // --- Scheduling statistics ---
  const completed = state.processes.filter(p => p.finishTime !== null);
  $("metricRows").innerHTML = state.processes.map(p => {
    const m = metrics(p);
    return `<tr><td>P${p.pid} ${escapeHTML(p.name)}</td><td>${m ? m.waiting : "—"}</td>` +
           `<td>${m ? m.turnaround : "—"}</td><td>${m ? m.response : "—"}</td></tr>`;
  }).join("");
  if (completed.length) {
    const avg = key => (completed.reduce((sum, p) => sum + Number(metrics(p)[key]), 0) / completed.length).toFixed(2);
    $("averages").textContent = `Average waiting: ${avg("waiting")} | Average turnaround: ${avg("turnaround")} | Average response: ${avg("response")}`;
  } else {
    $("averages").textContent = "Average waiting: — | Average turnaround: — | Average response: —";
  }

  // --- I/O device cards ---
  $("ioDeviceRows").innerHTML = Object.entries(state.ioDevices).map(([deviceName, device]) => {
    const active = state.processes.find(p => p.pid === device.busyPid);
    const queueText = device.queue.length ? device.queue.map(pid => `P${pid}`).join(", ") : "No queued orders";
    return `<article class="io-device-card">
      <div class="io-device-title"><strong>${escapeHTML(deviceName)}</strong>
        <span class="io-device-status ${device.busyPid === null ? "available" : "busy"}">${device.busyPid === null ? "Available" : "In use"}</span></div>
      <p>${active ? `Serving P${active.pid} — ${escapeHTML(active.name)}` : "Ready for an order"}</p>
      <small>${device.busyPid === null ? "No active I/O burst" : `Finishes at time ${device.until}`}</small>
      <div class="io-queue"><b>Device queue:</b> ${queueText}</div></article>`;
  }).join("");

  // --- Kernel log, Why box, Time Machine ---
  $("kernelLog").innerHTML = state.logs.map(l =>
    `<div class="log-entry"><span>[t=${l.time}]</span> ${escapeHTML(l.message)}</div>`).join("");
  $("whyBox").innerHTML = `<strong>Why?</strong><p>${escapeHTML(state.why)}</p>`;
  $("rewindSlider").max = Math.max(0, history.length - 1);
  $("rewindSlider").value = Math.max(0, history.length - 1);
  $("rewindLabel").textContent = `Time ${state.time}`;

  // --- Deadlock lab ---
  const dl = state.deadlock;
  const lockText = Object.entries(dl.locks).map(([n, l]) => `${n}: ${l.owner ? "held by Cook " + l.owner : "free"}`).join(" | ");
  const waitText = Object.entries(dl.wants).filter(([, w]) => w).map(([c, w]) => `Cook ${c} waits for ${w}`).join(", ") || "nobody is waiting";
  $("deadlockStatus").className = `detail-box ${dl.found ? "deadlock-alert" : ""}`;
  $("deadlockStatus").innerHTML = `${dl.found ? "<strong>⚠ DEADLOCK DETECTED</strong><br>" : "<strong>No deadlock</strong><br>"}${lockText}<br>${waitText}`;

  // --- Small UI touches ---
  $("quantumWrap").style.opacity = $("algorithm").value === "RR" ? "1" : ".55"; // quantum only matters for RR
  document.body.classList.toggle("hidden-story", $("viewMode").value === "OS");   // CSS hides story-only parts
  applySkin();                                                                    // swap OS <-> Story words
}


// ---------------------------------------------------------------------
// 11. BUTTON WIRING (events)
// ---------------------------------------------------------------------

$("startBtn").addEventListener("click", start);
$("pauseBtn").addEventListener("click", pause);
$("stepBtn").addEventListener("click", () => { pause(); oneStep(); });

// Reset: stop, build a new state, clear history, log the "boot" message.
$("resetBtn").addEventListener("click", () => {
  pause();
  state = initialState();
  history = [];
  log("Kernel initialized. Sample fast-food orders loaded.");
  saveHistory();
  render();
});

// Changing the algorithm updates state immediately.
$("algorithm").addEventListener("change", () => {
  state.algorithm = $("algorithm").value;
  if (state.algorithm === "RR") {              // rebuild the RR queue from Ready processes
    state.ready = state.processes.filter(p => p.state === "Ready" && p.arrival <= state.time).map(p => p.pid);
  }
  log(`Scheduler changed to ${state.algorithm}.`);
  render();
});
$("quantum").addEventListener("input", () => { state.quantum = Math.max(1, Number($("quantum").value) || 1); });
$("viewMode").addEventListener("change", render);   // Dual View button

// "New order" dialog: fill with defaults, then open it.
$("addProcessBtn").addEventListener("click", () => {
  $("newName").value = "";
  $("newArrival").value = state.time;
  $("newBurst").value = 4;
  $("newPriority").value = 3;
  $("newIOAfter").value = 2;
  $("newIOBurst").value = 2;
  $("newIODevice").value = "Grill";
  $("processDialog").showModal();
});
$("closeProcessDialog").addEventListener("click", () => $("processDialog").close());

// Dialog submit: validate, then create the process.
$("processForm").addEventListener("submit", e => {
  if (e.submitter && e.submitter.value === "cancel") return;
  e.preventDefault();                          // stop the page from reloading
  const name = $("newName").value.trim();
  const arrival = Number($("newArrival").value), burst = Number($("newBurst").value), priority = Number($("newPriority").value);
  const ioAfter = Number($("newIOAfter").value), ioBurst = Number($("newIOBurst").value), ioDevice = $("newIODevice").value;
  if (!name || arrival < 0 || burst < 1 || priority < 1 || ioAfter < 1 || ioBurst < 1 || ioAfter >= burst) {
    alert("Enter valid I/O settings. CPU units before I/O must be less than the total CPU burst.");
    return;
  }
  addProcess(name, arrival, burst, priority, null, ioAfter, ioBurst, ioDevice);
  $("processDialog").close();
});

// Buttons for the selected process.
$("threadBtn").addEventListener("click", () => createThread(selectedProcess()));
$("joinBtn").addEventListener("click", () => joinThread(selectedProcess()));
$("ioBtn").addEventListener("click", () => doIO(selectedProcess()));
$("yieldBtn").addEventListener("click", () => yieldCPU(selectedProcess()));
$("terminateBtn").addEventListener("click", () => terminate(selectedProcess()));
$("childBtn").addEventListener("click", () => createChild(selectedProcess()));

// System-call buttons in the Kernel panel (same functions).
$("createCall").addEventListener("click", () => $("addProcessBtn").click());
$("joinCall").addEventListener("click", () => joinThread(selectedProcess()));
$("yieldCall").addEventListener("click", () => yieldCPU(selectedProcess()));
$("ioCall").addEventListener("click", () => doIO(selectedProcess()));

// Time Machine: restore an old copy of `state`.
$("rewindBtn").addEventListener("click", () => {
  pause();
  const index = Number($("rewindSlider").value);
  if (!history[index]) return;
  state = JSON.parse(JSON.stringify(history[index]));   // copy so history stays untouched
  history = history.slice(0, index + 1);                // forget the "future"
  nextPid = state.nextPid;                              // restore ID counters
  nextTid = state.nextTid;
  $("algorithm").value = state.algorithm;               // keep the controls in sync
  $("quantum").value = state.quantum;
  log(`Time Machine restored simulation to time ${state.time}.`);
  saveHistory();
  render();
});
// Moving the slider only previews the time label.
$("rewindSlider").addEventListener("input", () => {
  const snap = history[Number($("rewindSlider").value)];
  if (snap) $("rewindLabel").textContent = `Time ${snap.time}`;
});

// Deadlock lab buttons. Each button carries data-cook and data-lock.
document.querySelectorAll(".lock-btn").forEach(btn =>
  btn.addEventListener("click", () => tryLock(btn.dataset.cook, btn.dataset.lock)));
$("resolveBtn").addEventListener("click", resolveDeadlock);
$("resetLabBtn").addEventListener("click", () => { state.deadlock = newDeadlockLab(); log("Deadlock lab reset."); render(); });

// Benchmark button.
$("benchBtn").addEventListener("click", runBenchmark);


// ---------------------------------------------------------------------
// 12. BOOT (Q1 ANSWER: what happens when the simulation "boots")
// ---------------------------------------------------------------------
// 1) initialState() builds the kernel data (processes, queues, devices).
// 2) The kernel writes its first log line.
// 3) saveHistory() stores time 0 so the Time Machine can return here.
// 4) render() draws the dashboard. We start in USER mode; the simulator
//    only switches to KERNEL mode during system calls, context switches,
//    interrupts and process exit.
state = initialState();
log("Kernel initialized. Sample fast-food orders loaded.");
saveHistory();
render();
