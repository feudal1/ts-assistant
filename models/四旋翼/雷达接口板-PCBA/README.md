# TFmini-S UART4 Interface PCBA

Revision A is a quote-ready engineering candidate. KiCad DRC reports 0 violations and 0 unconnected pads. The board has been rendered and the Gerber, drill, and placement files are generated in `manufacturing/`.

**Production hold:** confirm the exact TFmini-S module/cable pin order and mating connector before ordering. The current design assumes the sensor connector is JST-GH 1.25 mm with pin order 1=5V, 2=RXD, 3=TXD, 4=GND. A reversed or different connector must not be plugged in. Also confirm the selected ESC has a regulated 5V BEC rated for at least 1A.

## Circuit

- J1 connects to the TFmini-S module: 5V, sensor RXD, sensor TXD, GND.
- J2 is a four-pin UART4 harness: pin 1 NC, pin 2 FC TX4, pin 3 FC RX4, pin 4 GND.
- J3 takes regulated 5V from the ESC BEC: pin 1 +5V, pin 2 GND.
- Signal paths cross by function: FC TX4 goes to sensor RXD; sensor TXD goes to FC RX4.
- The ESC BEC powers the sensor. Do not connect J3 +5V to the flight controller 5V rail. Grounds are common.
- UART is direct 3.3V TTL; this board does not translate voltage levels or provide a regulator.

## Connector and Assembly BOM

See `manufacturing/BOM.csv`. The board uses JST-GH SMT top-entry headers. The mating cable side is JST-GH housing `GHR-04V-S` / `GHR-02V-S` with the matching crimp contacts. Confirm these against the actual TFmini-S cable before purchase.

To avoid user soldering, the assembly vendor must supply the J2 pigtail and either solder its three wires to the selected flight controller's TX4/RX4/GND pads or use a flight controller with a matching UART plug. The current Matek H743-MINI candidate is revision-dependent and the UART4 pads/connector availability has not been verified. Include the actual flight controller in the vendor's harness work order if it has solder pads.

## Manufacture

- 2-layer FR-4, 1.6 mm, 1 oz copper, board outline 21 x 20 mm.
- SMT assembly on the front side; four 0.30 mm plated vias.
- BOM and front-side centroid file are in `manufacturing/`.
- Gerbers are in `manufacturing/Gerber/`; Excellon files are in `manufacturing/Drill/`.
- `generate_board.py` recreates the KiCad PCB from the installed KiCad 10 footprint library.
- Board origin is the top-left corner for positive placement coordinates.

Before production release, verify the module pin sequence and keying, source a 5V/1A ESC BEC, confirm the FC UART4 voltage/pad mapping, and have the vendor continuity-check the first assembled board and cable harness. ArduPilot setup remains on an unused serial port configured for Benewake TFmini; test with propellers removed.
