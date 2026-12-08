# AULA S35 PRO configuration protocol

The official Windows driver for this mouse ships as “狼蛛AULA-S350PRO”; the mouse itself is sold as the S35 PRO.

Recovered from the vendor driver `狼蛛AULA-S350PRO.exe` (PDB name *YXT Mouse Demo*, SHA-256
`71e519712e6a5cecb7caa8ac5add3b5173160b9d3612d6605efe8ae8456563ec`) with REA/Ghidra, then confirmed against a live S35 PRO (2.4 GHz receiver,
mouse firmware 2.3.0007, receiver 2.3.0004, sensor PAW3311).

Addresses below are functions in that executable.

## Transport

| | |
|---|---|
| Vendor ID | `0xB6A4` |
| Product IDs | `0x4000/0x4090/0x40A0/0x40B0` wired, `0x4001/0x4091/0x40A1/0x40B1` 2.4 GHz receiver |
| Config collection | usage page `0xFF01`, usage 1, **feature report 6**, 41 bytes |
| Status collection | usage page `0xFF00`, usage 1, input report 5, 17 bytes |

Every command is one `SetFeature(6)` (`0x480cc0`). Reads are followed by `GetFeature(6)` (`0x481060`).

```
request : [06] 00 00 CMD SEQ SUB ADDR_LO ADDR_HI LEN DATA… (padded to 41 bytes)
response: [06] 00 00 CMD SEQ SUB ADDR_LO ADDR_HI LEN DATA…  (read commands only)
```

`SEQ` increments per packet and is echoed. Read commands are the write command with bit 7 set.
A response with `LEN = 0` means "not ready / mouse asleep"; the vendor retries up to 5 times.
Writes are not acknowledged. Payloads are at most 32 bytes; longer blobs are written in 32-byte chunks at
increasing `ADDR`.

## Commands

| Write | Read | Sub / addr | Payload |
|---|---|---|---|
| — | `81` | — | `[status, packed battery (bit 7 charging, bits 0–6 percentage), sensor chip index]` |
| `02` | `82` | sub 1 | 4 × u16 BE per-profile "random" sync tags (driver bookkeeping) |
| `02` | `82` | sub 2 | active profile `0–2` |
| `02` | `82` | sub 3 | sleep timeout, u16 LE seconds (UI 1–30 min) |
| `02` | `82` | sub 4 | deep-sleep timeout, u16 LE seconds (UI 1–30 min) |
| `02` | `82` | sub 5 | sensor flags: bit0 angle snapping, bit1 ripple control (jitter correction on chip 12), bit7 motion smoothing |
| `02` | `82` | sub 6 | lift-off distance (chips 6/12: 1 mm = 0, 2 mm = 2; chip 7: 1 mm = 2, 2 mm = 3; others fixed 0) |
| — | `82` | sub 7 | charge counter |
| `03` | `83` | — | report interval: `8/4/2/1` = 125/250/500/1000 Hz (8 kHz models use 125 µs units) |
| `04` | `84` | addr = slot × 4 | 4-byte button binding, 16 slots |
| `05` | `85` | addr = idx × 4 | 4-byte wheel binding (0 = up, 1 = down) |
| `06` | `86` | — | DPI: `[enable mask, active stage (1-based), 8 × u16 LE sensor register, u16 extra]` |
| `07` | `87` | — | 8 × DPI colour `[G, R, B]` |
| `08` | `88` | sub = slot, addr = offset | macro, ≤ 512 bytes |
| `09` | `89` | addr = n × 25 | lighting record (see below) |
| `0A` | `8A` | sub 2 | debounce ms (UI 1–20) |
| `0A` | `8A` | sub 6 | wake on movement (0/1) |
| — | `F0` | sub 1 / 2 | firmware version string / build id |
| — | `F1` | sub 1 | receiver firmware version |

### Battery decoding (`0x44eee0`, command `81`)

The battery byte is packed, not an unsigned percentage: **bit 7 is the charging flag; bits 0–6 are the percentage**.
This applies to the vendor's common INFO decoder, not a separate USB-only command. `Mouse.state.info.batteryRaw`
preserves the original byte; `battery` and `charging` expose the decoded value and flag. The app rejects absent,
non-byte or decoded values above 100 rather than clamping them into a plausible percentage.

Evidence from the exact executable named above, re-extracted from the official
[S35PRO V1.0.2 package](https://cdn2.aulacn.com/apps/mouse/%E7%8B%BC%E8%9B%9BAULA-S35PRO_V1.0.2.exe)
(installer SHA-256 `af590fbb2e34339e3ef9ef072baf232df43c6a8dfaf9af1063b33121c19801aa`):

- `0x44efc8` loads the battery byte; `0x44efe4` compares it with `0x80` and shows `in_charge` with `true`/`false`.
- `0x44f01a` masks the same byte with `0x7f`, then the driver sends that result to `battery_progress` and `battery_Text`.
- The vendor clamps masked values above 100; this app deliberately omits them instead, so malformed data is not
  presented as a full battery. For example `FF` is invalid after masking, while `E4` is valid.
- REA/Ghidra pseudocode evidence: `ev_26711a1e5467276d1e9946b3dc99e7cd316ccc8db82511aca53e00fd5458a977`.
  Assembly corroboration: `ev_788293b4a7c512eb85af82380f61eda2e0196d64a8b42589287b5f27cfcbf119`.

The earlier hardware-captured USB response `81 → 00 E4 08` therefore decodes as **100% with the charging flag set**,
not an unavailable battery. This establishes the format against vendor code and one captured USB sample; a fresh
USB read and a physical charge/discharge transition have not yet been exercised for this decoder.

Profile-specific data (rate, DPI, buttons, wheel, lighting, macros) always refers to the **active** profile;
switch with `02/sub 2` first. Hardware button slots on the S35 PRO: 0 left, 1 wheel click, 2 right, 3 back,
4 forward, 5 DPI (slot 6 = hidden LED button).

### DPI

Stages hold sensor register values, not DPI. The driver converts with per-sensor tables from
`DeviceFeature.ini` (`[ChipN]`), selected by the chip index from command `81`. Chip 8 = PAW3311,
100–12000 DPI in steps of 100 (e.g. 1200 → 13, 12000 → 143).

### Button bindings (`0x477830`)

| Bytes | Action |
|---|---|
| `00 00 00 00` | disabled |
| `01 mask` | mouse button: 01 left, 02 right, 04 middle, 08 back, 10 forward |
| `02 usage` | keyboard key (HID usage) |
| `04 lo hi` | consumer control usage (e.g. `E9 00` vol+, `CD 00` play/pause, `92 01` calculator) |
| `05 01` / `05 81` | wheel up / down |
| `0B 01` / `0B 81` | horizontal scroll right / left |
| `06 03` | polling-rate cycle |
| `07 01` / `07 04` | lighting mode cycle / lighting on-off |
| `08 01/02/03` | DPI + / − / cycle |
| `09 01/02/03` | profile next / previous / cycle; `09 04 n` = profile n |
| `0A mode slot` | play macro stored in `slot`; mode 0 = N times, 1 = while held, 2 = toggle |

The driver always stores a button's macro in the macro slot with the same number as the button.
Shortcuts (copy, paste, Win+D …), double click and rapid fire are ordinary macros.

### Macros (`0x481590` writer, `0x481f40` reader)

```
[repeat u16 LE][body length u16 LE] events…
key / mouse : code, (release ? 0x80 : 0) | delay        delay 0–127 ms
              code, release ? FF : 7F, FF, d24           delay = 127 + d24
wheel       : FD, delta, 00, delay                       delay 0–255 ms
              FD, delta, 00, FF, FF, d24                 delay = 255 + d24
move        : FE, delay, x16, y16                        delay 0–255 ms
              FE, FF, x16, y16, FF, d24                  delay = 255 + d24
```

Keys use HID usages `04–E7`; mouse buttons inside macros are `E8` left, `E9` right, `EA` middle,
`EB` back, `EC` forward. Delays are the wait after the event.

### Lighting (`0x481ae0`)

Record 0: `[mode, u16 aux]`. Mode byte = `0x80 | n`, plus `0x40` for power saving (lights off while moving).
n: 1 Constant, 2 Flowing water, 3 Mono water, 4 DPI breathing, 5 Cycle breathing, 6 Enraptured,
7 Neon, 8 Ambilight, 9 Off.

Record n (addr n × 25): `[speed 1–7, direction, 6 − brightness(1–6), colour enable mask, 7 × [G, R, B]]`.
Which controls apply to which effect comes from `[LEDEN]` in `DeviceFeature.ini`.

### Status report (input report 5)

`[online, buttons lo, buttons hi, –, –, profile, rate, DPI stage (1-based), lighting mode, …]`.
`online = 0` means the **receiver** can't reach the mouse in 2.4 GHz mode. It is not a USB connection flag.
The app therefore uses this flag only for wireless reachability and accepts wired profile/DPI status updates even
when the byte is zero. Actual USB unplugging is handled by WebHID's `disconnect` event.

#### Observed wired status (PID `4090`, firmware `2.3.0007`)

The existing, open USB session emitted these input-report-5 payloads (WebHID supplies the report ID separately):

```
button press  : 00 01 00 00 00 00 08 01 89 00 00 00 00 00 00 00
button release: 00 00 00 00 00 00 08 01 89 00 00 00 00 00 00 00
```

In that same session, serialized read-only queries through the app's existing transport returned `81 → 00 E4 08`
and `83 → 08` (125 Hz), without opening/closing the device or changing settings. This confirms that byte 0 can be
zero while the wired control endpoint answers. The battery byte `E4` (228) is packed: it means 100% with the
charging flag set, as confirmed by the vendor decoder above. The press/release bytes and INFO response above
are captured hardware fixtures; stage/profile changes in `tests/status.html` are synthetic variations.
