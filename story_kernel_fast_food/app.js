// Story Kernel: a small, readable, tick-based OS scheduling simulator.

//this creates a shortcut for finding HTML elements using their ID.
const $ = (id) => document.getElementById(id);

//Global variables that will be used in every line of code. (let means reassignable variable)
let state; //stores the current simulation information 
let history = [];
let timer = null;
let nextPid = 1;
let nextTid = 1;

//This function purpose is to create new processes. This is the most important function
//Every process in the simulation will be created through here.
function makeProcess(name, arrival, burst, priority, parent = null) {
  const pid = nextPid++; //Generates a Proccess Id.
  return {
    pid, name, arrival, burst, //this returns the created object back to who called this function.

    remaining: burst, //this initially sets the remaining CPU time equal to the total burst time.
    priority, 
    parent,
    state: arrival === 0 ? "Ready" : "New", //this determine the initial state if its Ready or New.
    startTime: null, 
    finishTime: null, 
    waiting: 0, 
    response: null,
    registers: { PC: 0, ACC: 0, IR: "WAIT", SP: 1000 }, //these represents the simulated CPU Registers.
    threads: [], //this is where the process threads will be stored.
    ioUntil: 0, 
    ioUsed: false, //these track whether the process is waiting for input/output, has used I/O, and has been terminated.
    terminated: false
  };
}

//this function creates a thread inside an existing process.
//the process is the order, while a thread is a woker assigned to the order.
function makeThread(process, name = "Kitchen worker") {
  const thread = { 
    tid: nextTid++, //this generated a unique Thread ID
    pid: process.pid, //connect the thread to its parent process
    name, 
    state: "Ready", //sets the thread initial state to ready
    shared: "Order details / inventory", //represents resources shared by threads.
    private: `Stack T${nextTid - 1}` //uses a template literal to create a unique stack name
  };
  
  process.threads.push(thread); //this method adds the new thread into the process thread array
  return thread; //return the created thread 
}

//This is the intial state of the simulation 
//Purpose: Initialize or resets the entire simulation
function initialState() {
  //this is the initial reset of booth process and threads at 1
  nextPid = 1; 
  nextTid = 1;

  //this is the initial samples for food orders
  const processes = [
    makeProcess("Burger Combo", 0, 5, 2),
    makeProcess("Chicken Meal", 1, 3, 1),
    makeProcess("Fries & Soda", 2, 4, 3)
  ];

  processes.forEach(p => makeThread(p)); //this executes a function for every item in an array

  return { 
    time: 0, //current simulation time
    processes, //all processes
    running: null, //current executing processes
    ready: [], //empty ready queue array(the displayed queue is calculate seperately)
    gantt: [], //store Cpu execution
    switches: 0, //counts context switches 
    lastPid: null, //Previous process that run
    logs: [], //Stores system activities 
    paused: true, //indicates if the simulation is paused 
    quantumLeft: 2, //remaining round robin time quantum
    algorithm: "FCFS", //selected scheduling algorithm
    quantum: 2, //time allocated to each process in RR
    why: "Simulation is ready. Choose an algorithm and press Start or Step." }; //explanation of the current scheduling decision.
}

//this function records activities happening inside the operating system
function log(message) { 
  state.logs.unshift({ // unshift() adds an item to the beginning of the array
    time: state.time, 
    message });

  state.logs = state.logs.slice(0, 60); // this keeps only the first 60 entries 
}

//this creates a copy of the current simulation state
function snapshot() {
  // JSON.stringify converts the object into a json string
  // JSON.parse converts the json string back into a javascript object
  return JSON.parse(JSON.stringify(state));
}

//This function purpose is to save the simulation's current state so the user can rewind it later
function saveHistory() {
  history.push(snapshot());//save a copy of the current simulation

  if (history.length > 300){ //checks if there are more than 300 saved states.
    history.shift(); //removes oldest saved state 
  } 

  $("rewindSlider").max = Math.max(0, history.length - 1); //set maximum position of the rewind slider
  $("rewindSlider").value = history.length - 1; //moves the slider to the latest saved state 
  $("rewindLabel").textContent = `Time ${state.time}`; //changes displayed text 
}

//this function purpose is to change the state of a process and updates its threads.
function setState(p, newState) { // p = process state, newState = New state to assign 

  if (p.state !== newState) {
    p.state = newState; // Updates the process state 
    
    p.threads.forEach(t => {  // this loops through all threads belonging to the process.
      if (newState === "Terminated") t.state = "Terminated"; 
      else if (newState === "Running") t.state = "Running"; 
      else if (newState === "Ready") t.state = "Ready"; });
  }
}

// this get all the processes that have not yet terminated
function activeProcesses() {
   return state.processes.filter ( // filter() creates a new array containing only items that satisfy a condition 
    p => p.state !== "Terminated"); 
  }

// This function gets all the processes that are ready to use the CPU
function readyList() {
   return state.processes.filter(
    p => p.state === "Ready" && p.arrival <= state.time); //the process must be ready and already arrived 
  }


function sortReady(list) {
  const alg = state.algorithm;
  if (alg === "SJF") 
    return list.sort((a,b) => 
      a.remaining - b.remaining || 
      a.arrival - b.arrival || 
      a.pid - b.pid
    );

  if (alg === "PRIORITY") 
    return list.sort((a,b) => 
      a.priority - b.priority || 
      a.arrival - b.arrival || 
      a.pid - b.pid
    );

  if (alg === "RR") 
    return list.sort((a,b) => 
      a.arrival - b.arrival || 
      a.pid - b.pid
    );
    return list.sort((a,b) => 
      a.arrival - b.arrival || 
      a.pid - b.pid
    );
}

function chooseProcess() {
  const ready = sortReady(readyList());
  if (!ready.length) return null;
  const chosen = ready[0];
  let reason = "";
  if (state.algorithm === "FCFS") reason = "FCFS selects the ready order that arrived earliest.";
  if (state.algorithm === "SJF") reason = "SJF selects the ready order with the shortest remaining CPU burst.";
  if (state.algorithm === "RR") reason = "Round Robin selects the next order in the ready queue and gives it a time quantum.";
  if (state.algorithm === "PRIORITY") reason = "Priority scheduling selects the ready order with the smallest priority number.";
  return { chosen, reason };
}

function releaseArrivals() {
  state.processes.forEach(p => {
    if (p.state === "New" && p.arrival <= state.time) {
      setState(p, "Ready");
      log(`Process ${p.pid} (${p.name}) arrived and entered the ready queue.`);
    }
    if (p.state === "Waiting" && p.ioUntil <= state.time) {
      setState(p, "Ready");
      p.registers.IR = "I/O COMPLETE";
      log(`I/O completed for process ${p.pid}; it returned to the ready queue.`);
    }
  });
}

function scheduleIfNeeded() {
  if (state.running && state.algorithm === "PRIORITY") {
    const best = sortReady(readyList())[0];
    if (best && best.priority < state.running.priority) {
      const old = state.running;
      setState(old, "Ready"); state.running = null;
      log(`Preemption: higher-priority process ${best.pid} moved ahead of ${old.pid}.`);
    }
  }

  if (!state.running) {
    const result = chooseProcess();
    if (!result) return;
    const p = result.chosen;
    if (state.lastPid !== null && state.lastPid !== p.pid) state.switches++;
    state.lastPid = p.pid;
    state.running = p;
    setState(p, "Running");
    if (p.startTime === null) { p.startTime = state.time; p.response = state.time - p.arrival; }
    state.quantumLeft = state.quantum;
    state.why = `${result.reason} Selected: ${p.name} (PID ${p.pid}).`;
    p.registers.IR = "CPU EXECUTE";
    log(`Context switch → ${p.name} (PID ${p.pid}) is now running. ${result.reason}`);
  }
}

function oneStep() {
  if (activeProcesses().length === 0) return;
  state.algorithm = $("algorithm").value;
  state.quantum = Math.max(1, Number($("quantum").value) || 1);
  releaseArrivals();
  scheduleIfNeeded();

  const current = state.running;
  if (!current) {
    state.gantt.push({ time: state.time, pid: null, name: "IDLE", type: "idle",
      why: "No process was ready, so the CPU remained idle for this time unit." });
    state.time++;
    log("CPU idle: no ready process.");
    saveHistory(); render();
    return;
  }

  current.remaining--;
  current.registers.PC++;
  current.registers.ACC += 1;
  state.gantt.push({ time: state.time, pid: current.pid, name: current.name, type: "run",
    why: state.why });
  state.time++;
  // Waiting time grows for all processes that are ready but not using the CPU.
  state.processes.forEach(p => { if (p.state === "Ready") p.waiting++; });

  if (current.remaining <= 0) {
    current.remaining = 0; current.finishTime = state.time;
    setState(current, "Terminated"); current.registers.IR = "EXIT";
    log(`Process ${current.pid} (${current.name}) finished. Exit system call completed.`);
    state.running = null;
    state.why = `${current.name} completed its ${current.burst}-unit CPU burst and was terminated.`;
  } else if (state.algorithm === "RR" && --state.quantumLeft <= 0) {
    setState(current, "Ready"); state.running = null;
    log(`Time quantum expired for ${current.name}; it returned to the ready queue.`);
    state.why = "Round Robin moves the running process to the back of the ready queue when its quantum expires.";
  }
  saveHistory(); render();
}

function start() {
  if (timer) return;
  state.paused = false;
  timer = setInterval(() => {
    if (activeProcesses().length === 0) { pause(); return; }
    oneStep();
  }, 850);
}

function pause() { if (timer) clearInterval(timer); timer = null; state.paused = true; }
function addProcess(name, arrival, burst, priority, parent = null) {
  const p = makeProcess(name, arrival, burst, priority, parent);
  makeThread(p);
  state.processes.push(p);
  log(`System call: create_process() → PID ${p.pid} (${p.name}) created.`);
  if (p.arrival <= state.time) setState(p, "Ready");
  render();
}
function selectedProcess() {
  const pid = Number($("processSelect").value);
  return state.processes.find(p => p.pid === pid);
}
function doIO(p) {
  if (!p || p.state === "Terminated") return;
  if (p === state.running) state.running = null;
  setState(p, "Waiting"); p.ioUntil = state.time + 2; p.ioUsed = true;
  p.registers.IR = "I/O REQUEST";
  log(`System call: io_request(PID ${p.pid}) → waiting for grill/fryer until time ${p.ioUntil}.`);
  state.why = `${p.name} requested I/O (for example, waiting for the grill or fryer), so it moved to Waiting.`;
  render();
}
function terminate(p) {
  if (!p || p.state === "Terminated") return;
  if (p === state.running) state.running = null;
  setState(p, "Terminated"); p.finishTime = state.time;
  p.registers.IR = "TERMINATE";
  log(`System call: terminate_process(PID ${p.pid}).`);
  render();
}
function createThread(p) {
  if (!p || p.state === "Terminated") return;
  const t = makeThread(p, `Worker ${p.threads.length + 1}`);
  log(`System call: create_thread() → TID ${t.tid} joined process ${p.pid}. Shared: ${t.shared}; private: ${t.private}.`);
  render();
}
function createChild(p) {
  if (!p || p.state === "Terminated") return;
  addProcess(`${p.name} - add-on`, state.time, 2, p.priority, p.pid);
  log(`Parent-child relationship: new process is a child of PID ${p.pid}.`);
}
function yieldCPU(p) {
  if (!p || p !== state.running) { log("Yield ignored: selected process is not currently running."); render(); return; }
  setState(p, "Ready"); state.running = null;
  p.registers.IR = "YIELD";
  log(`System call: yield() → PID ${p.pid} voluntarily released the CPU.`);
  state.why = `${p.name} called yield(), allowing another ready order to use the CPU.`;
  render();
}
function metrics(p) {
  if (p.finishTime === null) return null;
  return { waiting: p.waiting, turnaround: p.finishTime - p.arrival,
    response: p.response === null ? "—" : p.response };
}
function render() {
  $("clock").textContent = `Time: ${state.time}`;
  $("statTime").textContent = state.time;
  $("statRunning").textContent = state.running ? `P${state.running.pid}` : "None";
  $("statReady").textContent = readyList().length;
  $("statSwitches").textContent = state.switches;
  $("cpuState").textContent = state.running ? "RUNNING" : "IDLE";
  $("cpuName").textContent = state.running ? state.running.name : "No order running";
  $("cpuDescription").textContent = state.running ? `PID ${state.running.pid} • ${state.running.remaining} CPU units left` : "Waiting for a ready order.";
  $("modeBadge").textContent = state.running ? "KERNEL MODE" : "USER MODE";
  $("modeBadge").className = `pill ${state.running ? "kernel" : "user"}`;

  $("processRows").innerHTML = state.processes.map(p => `<tr><td><strong>P${p.pid}</strong> <span class="story-name">${escapeHTML(p.name)}</span></td><td><span class="state ${p.state}">${p.state}</span></td><td>${p.priority}</td><td>${p.arrival}</td><td>${p.burst}</td><td>${p.remaining}</td><td>${p.parent ? "P"+p.parent : "—"}</td></tr>`).join("");
  const currentSelection = $("processSelect").value;
  $("processSelect").innerHTML = state.processes.map(p => `<option value="${p.pid}">P${p.pid} - ${escapeHTML(p.name)}</option>`).join("");
  if (state.processes.some(p => String(p.pid) === currentSelection)) $("processSelect").value = currentSelection;
  const selected = selectedProcess();
  if (selected) {
    $("pcbDetails").innerHTML = `<strong>PCB: PID ${selected.pid} — ${escapeHTML(selected.name)}</strong><br>State: ${selected.state} | Parent PID: ${selected.parent ?? "None"} | I/O until: ${selected.ioUntil || "—"}<br>Registers: PC=${selected.registers.PC}, ACC=${selected.registers.ACC}, IR=${selected.registers.IR}, SP=${selected.registers.SP}<br>Threads: ${selected.threads.length} | Shared resource: order ticket / food inventory | Private resources: each thread's own stack`;
  }
  $("readyQueue").innerHTML = sortReady(readyList()).map(p => `<span class="queue-item">P${p.pid} · ${escapeHTML(p.name)}</span>`).join("") || '<span class="muted">No waiting orders</span>';
  $("threadRows").innerHTML = state.processes.flatMap(p => p.threads.map(t => `<tr><td>T${t.tid}</td><td>P${p.pid}</td><td>${t.state}</td><td>Shared: ${t.shared}<br>Private: ${t.private}</td></tr>`)).join("");
  $("gantt").innerHTML = state.gantt.map((g,i) => `<button class="gantt-block ${g.type}" data-index="${i}" title="Time ${g.time}"><strong>${g.type === "idle" ? "IDLE" : "P"+g.pid}</strong><small>t=${g.time}<br>${escapeHTML(g.name)}</small></button>`).join("") || '<span class="muted">The Gantt chart will appear when the simulation starts.</span>';
  $("gantt").querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
    const g = state.gantt[Number(btn.dataset.index)];
    $("whyBox").innerHTML = `<strong>Why at time ${g.time}?</strong><p>${escapeHTML(g.why)}</p>`;
  }));
  const completed = state.processes.filter(p => p.finishTime !== null);
  $("metricRows").innerHTML = state.processes.map(p => { const m=metrics(p); return `<tr><td>P${p.pid} ${escapeHTML(p.name)}</td><td>${m ? m.waiting : "—"}</td><td>${m ? m.turnaround : "—"}</td><td>${m ? m.response : "—"}</td></tr>`; }).join("");
  if (completed.length) {
    const avg = key => (completed.reduce((sum,p) => sum + Number(metrics(p)[key]),0)/completed.length).toFixed(2);
    $("averages").textContent = `Average waiting: ${avg("waiting")} | Average turnaround: ${avg("turnaround")} | Average response: ${avg("response")}`;
  } else $("averages").textContent = "Average waiting: — | Average turnaround: — | Average response: —";
  $("kernelLog").innerHTML = state.logs.map(l => `<div class="log-entry"><span>[t=${l.time}]</span> ${escapeHTML(l.message)}</div>`).join("");
  $("whyBox").innerHTML = `<strong>Why?</strong><p>${escapeHTML(state.why)}</p>`;
  $("rewindSlider").max = Math.max(0, history.length-1);
  $("rewindSlider").value = Math.max(0, history.length-1);
  $("rewindLabel").textContent = `Time ${state.time}`;
  $("quantumWrap").style.opacity = $("algorithm").value === "RR" ? "1" : ".55";
  document.body.classList.toggle("hidden-story", $("viewMode").value === "OS");
}
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

$("startBtn").addEventListener("click", start);
$("pauseBtn").addEventListener("click", pause);
$("stepBtn").addEventListener("click", () => { pause(); oneStep(); });
$("resetBtn").addEventListener("click", () => { pause(); state = initialState(); history=[]; log("Kernel initialized. Sample fast-food orders loaded."); saveHistory(); render(); });
$("algorithm").addEventListener("change", () => { state.algorithm = $("algorithm").value; log(`Scheduler changed to ${state.algorithm}.`); render(); });
$("viewMode").addEventListener("change", render);
$("addProcessBtn").addEventListener("click", () => { $("newName").value=""; $("newArrival").value=state.time; $("newBurst").value=4; $("newPriority").value=3; $("processDialog").showModal(); });
$("processForm").addEventListener("submit", e => {
  e.preventDefault();
  const name=$("newName").value.trim(), arrival=Number($("newArrival").value), burst=Number($("newBurst").value), priority=Number($("newPriority").value);
  if (!name || arrival < 0 || burst < 1 || priority < 1) return;
  addProcess(name, arrival, burst, priority); $("processDialog").close();
});

$("threadBtn").addEventListener("click", () => createThread(selectedProcess()));
$("ioBtn").addEventListener("click", () => doIO(selectedProcess()));
$("yieldBtn").addEventListener("click", () => yieldCPU(selectedProcess()));
$("terminateBtn").addEventListener("click", () => terminate(selectedProcess()));
$("childBtn").addEventListener("click", () => createChild(selectedProcess()));
$("createCall").addEventListener("click", () => $("addProcessBtn").click());
$("joinCall").addEventListener("click", () => createThread(selectedProcess()));
$("yieldCall").addEventListener("click", () => yieldCPU(selectedProcess()));
$("ioCall").addEventListener("click", () => doIO(selectedProcess()));
$("rewindBtn").addEventListener("click", () => {
  pause(); const index=Number($("rewindSlider").value);
  if (history[index]) { state=JSON.parse(JSON.stringify(history[index])); history=history.slice(0,index+1); render(); log(`Time Machine restored simulation to time ${state.time}.`); render(); }
});
$("rewindSlider").addEventListener("input", () => { const s=history[Number($("rewindSlider").value)]; if(s) $("rewindLabel").textContent=`Time ${s.time}`; });

state = initialState();
log("Kernel initialized. Sample fast-food orders loaded.");
saveHistory();
render();
