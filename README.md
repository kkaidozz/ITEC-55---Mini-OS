# ITEC-55---Mini-OS
# Story Kernel — Fast Food Restaurant Mini-OS Simulator

## Run the project
1. Download and extract `StoryKernel_FastFood.zip`.
2. Open the `story_kernel_fast_food` folder.
3. Double-click `index.html` (or open it in Chrome, Edge, or Firefox).
4. Press **Step** to advance one time unit or **Start** to run automatically.

No installation, server, or external JavaScript library is required. An internet connection is only needed for the optional Google Font.

## Files
- `index.html` — page layout and controls.
- `style.css` — colors, layout, tables, and responsive styling.
- `app.js` — process, thread, kernel, scheduling, history, and statistics logic.

## How the simulator maps to a fast food restaurant
- Process = a customer's food order.
- CPU = the kitchen's main food-preparation station.
- CPU burst = time units needed to prepare an order.
- I/O wait = waiting for the grill, fryer, drink dispenser, or ingredients.
- Thread = a worker/task inside an order, such as grilling, frying, assembling, or packing.
- Shared resource = order ticket, inventory, or kitchen status.
- Private resource = each thread's own stack and working data.

## Required features represented
- **Kernel:** create/terminate process, create/join thread, I/O request, yield, User/Kernel Mode indicator, kernel log.
- **Processes / PCB:** PID, state, priority, arrival, burst, remaining time, registers, parent-child process link, five states (New, Ready, Running, Waiting, Terminated).
- **Threads / TCB:** multiple threads per process; shared and private resources displayed.
- **Schedulers:** FCFS, non-preemptive SJF, Round Robin with adjustable quantum, and preemptive Priority (smaller number means higher priority).
- **Visualization:** Gantt chart, ready queue, context-switch count, waiting/turnaround/response statistics.
- **Controls:** Start, Pause, Step, Reset.
- **Standout features:** OS View / Story View toggle, click a Gantt block for a "Why?" explanation, and Time Machine rewind/replay.

## Beginner notes / simplified assumptions
This is an educational simulation, not a real operating system. One CPU is simulated. SJF is non-preemptive. Round Robin uses a FIFO ready queue. Priority scheduling can preempt a running process when a higher-priority process arrives. I/O requests made from the controls wait for two simulation time units. Threads are represented in the TCB table; the process scheduler schedules processes rather than individual threads. Waiting time counts time units spent in the Ready state. Sample fast-food orders are provided so you can test the scheduler immediately.

## Suggested test
1. Choose Round Robin and set the quantum to `2`.
2. Press Reset, then Start.
3. Click a Gantt block to read the scheduling explanation.
4. Create a new order while the simulation is running.
5. Select a process and try Create thread, I/O request, Yield, or Terminate.
6. Drag the Time Machine slider to an earlier point and press Rewind.
