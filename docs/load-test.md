# Load test

The test loads the CPU and the GPU in steps and records what happens. It is meant to show whether the machine cools itself and stays up under load, and to compare today with last month.

> [!WARNING]
> The test puts real load on your hardware. If the machine has a bad power cable, a failing power supply or a cooler that is not seated, it can freeze or shut down. Close your games, save your work and stay near it. After sparks or a burning smell, unplug the machine and do not run the test.

## Phases

About 20 minutes in all:

| Phase | Time | Load |
|---|---|---|
| `repouso` (idle) | 30 s | None: the starting point |
| `cpu` | 2 min | Every CPU thread |
| `pausa` (pause) | 20 s | None |
| `gpu-50%` | 1 min | GPU half of the time |
| `gpu-100%` | 3 min | GPU all the time |
| `cpu+gpu` | 10 min | Both |
| `picos` (peaks) | 2 min | Both, on and off every 5 s |
| `resfriamento` (cool-down) | 1 min | None |

The CPU load is a floating-point loop on each thread. The GPU load is an OpenCL kernel that mixes arithmetic and memory reads over 256 MiB, in blocks of about 25 ms so that the screen keeps answering. Both are moderate on purpose: a dedicated stress tool can heat a machine more than this. What matters is that the load is the same every time.

## Cut-offs

The test reads the sensors every second and stops by itself if:

- the CPU reaches 90 °C, the SSD reaches 80 °C or the GPU goes above 90 °C (the config can [lower these](data.md#configuration), never raise them);
- the graphics card reports a power brake;
- a sensor stops answering, or one of the load generators dies;
- the reading or the log stops for 15 seconds. A separate thread kills the load in that case, even if the disk hangs.

If the test itself is killed, the kernel kills the generators with it. Only one test runs at a time.

## Start and stop

From the panel, **Testes → Iniciar teste**, or in a terminal:

```sh
phlegethon test               # asks before starting; Ctrl+C stops it
phlegethon test --validate    # 8 seconds of light load, to check the sensors
```

It needs an NVIDIA card with OpenCL.

## Reading the result

Every line of the log is synced to disk before the next one, so the log tells how far the test went even if the power goes out:

- **Completed.** The machine held this load. That is a good sign, not a guarantee: games load it in other ways, and for longer.
- **Aborted.** One of the cut-offs acted. The log says which.
- **Interrupted.** You stopped it.
- **No end.** The log just stops: the machine froze or lost power. The log says when and at what temperature, not why.

The panel compares the average of the last 20 readings of each phase. It shows the measured difference and also the difference without the change in outdoor temperature, if you set a location. When an improvement or a worsening appears only in the second one, the panel says "probable". Outdoor temperature is not the temperature of your room, so treat it as a hint.
