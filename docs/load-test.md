# Load test

The test loads the CPU, the GPU, the RAM and the SSD in steps and records what happens. It is meant to show whether the machine cools itself and stays up under load, and to compare today with last month.

> [!WARNING]
> The test puts real load on your hardware. If the machine has a bad power cable, a failing power supply or a cooler that is not seated, it can freeze or shut down. Close your games, save your work and stay near it. After sparks or a burning smell, unplug the machine and do not run the test.

## Phases

About 24 minutes in all:

| Phase | Time | Load |
|---|---|---|
| `idle` | 30 s | None: the starting point |
| `cpu` | 2 min | Every CPU thread |
| `pause` | 20 s | None |
| `gpu-50%` | 1 min | GPU half of the time |
| `gpu-100%` | 3 min | GPU all the time |
| `cpu+gpu` | 10 min | Both |
| `bursts` | 2 min | Both, on and off every 5 s |
| `ram` | 2 min | Part of the free RAM, filled and read back |
| `ssd` | 2 min | A temporary file, written and read back |
| `cooldown` | 1 min | None |

The CPU load is a floating-point loop on each thread. The GPU load is an OpenCL kernel that mixes arithmetic and memory reads over 256 MiB, in blocks of about 25 ms so that the screen keeps answering. Both are moderate on purpose: a dedicated stress tool can heat a machine more than this. What matters is that the load is the same every time.

### RAM

Four threads fill part of the free memory, read it back and write its complement, so that every bit is read as 0 and as 1. One wrong value aborts the test. The cause can be the memory, its settings or the processor, and a clean result does not replace a full memory test such as Memtest86+.

The amount is what is available when the phase starts, minus 2 GiB for the system and minus 10% of the whole RAM. If other programs take that margin during the phase, the test gives memory back. With less than 512 MiB to use, the phase is skipped and the log says why.

### SSD

Two threads write a 2 GiB file and read it back, checking every block. Most of the load is reading, which does not wear the drive.

- **Nothing is left behind.** The file never has a name. The system frees the space when the test ends for any reason, and after a power cut when the disk is mounted again.
- **The disk never fills up.** The file does not grow. The phase is skipped if less than 10% of the disk, or 10 GiB, would stay free, and the test stops if other programs leave less than 5 GiB.
- **Writes are limited** to 16 GiB for each test, spread over the phase.
- **Only the measured drive.** The phase is skipped if the Phlegethon data is not on the SSD whose temperature is read, because the cut-off would not protect it.

## Cut-offs

The test reads the sensors every second and stops by itself if:

- the CPU reaches 90 °C, the SSD reaches 80 °C or the GPU goes above 90 °C (the config can [lower these](data.md#configuration), never raise them);
- the graphics card reports a power brake;
- the RAM or the SSD gives back something different from what was written, or the SSD returns an error;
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

On battery, the panel and the terminal warn you before the test. The limits of the CPU and the GPU are usually lower there, so the result can only be compared with other tests on battery, and 24 minutes of load use a lot of charge. The power source is in the last column of the log: `ac`, `battery`, `none` without a battery in the machine, or empty if it could not be read.

## Reading the result

Every line of the log is synced to disk before the next one, so the log tells how far the test went even if the power goes out:

- **Completed.** The machine held this load. That is a good sign, not a guarantee: games load it in other ways, and for longer.
- **Aborted.** One of the cut-offs acted. The log says which.
- **Interrupted.** You stopped it.
- **No end.** The log just stops: the machine froze or lost power. The log says when and at what temperature, not why.

The panel compares the average of the last 20 readings of each phase, if both tests ran the same phase before it. The cool-down of tests from before the RAM and SSD phases is left out for that reason. It shows the measured difference and also the difference without the change in outdoor temperature, if you set a location. When an improvement or a worsening appears only in the second one, the panel says "probable". Outdoor temperature is not the temperature of your room, so treat it as a hint.

Two tests are compared only if both ran on the same power source from start to end. A test in which it changed is marked and gets no conclusion, although a cut-off or a log without an end still counts. Tests from before the source was recorded are compared as always on a machine without a battery, and with nothing on a laptop.
