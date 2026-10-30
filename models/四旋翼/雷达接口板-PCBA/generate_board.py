from pathlib import Path
import pcbnew


ROOT = Path(__file__).resolve().parent
KICAD_ROOT = next(
    parent for parent in Path(pcbnew.__file__).resolve().parents
    if (parent / "share" / "kicad" / "footprints").is_dir()
)
FOOTPRINTS = KICAD_ROOT / "share" / "kicad" / "footprints"
MM = pcbnew.FromMM


def point(x, y):
    return pcbnew.VECTOR2I(MM(x), MM(y))


def add_track(board, net, layer, a, b, width=0.25):
    track = pcbnew.PCB_TRACK(board)
    track.SetStart(point(*a))
    track.SetEnd(point(*b))
    track.SetWidth(MM(width))
    track.SetLayer(layer)
    track.SetNet(net)
    board.Add(track)


def add_via(board, net, pos):
    via = pcbnew.PCB_VIA(board)
    via.SetPosition(point(*pos))
    via.SetWidth(MM(0.6))
    via.SetDrill(MM(0.3))
    via.SetViaType(pcbnew.VIATYPE_THROUGH)
    via.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
    via.SetNet(net)
    board.Add(via)


def add_text(board, text, x, y, size=0.85):
    item = pcbnew.PCB_TEXT(board)
    item.SetText(text)
    item.SetPosition(point(x, y))
    item.SetTextSize(point(size, size))
    item.SetTextThickness(MM(0.15))
    item.SetLayer(pcbnew.F_SilkS)
    board.Add(item)


def add_edge(board, a, b):
    edge = pcbnew.PCB_SHAPE(board)
    edge.SetShape(pcbnew.SHAPE_T_SEGMENT)
    edge.SetStart(point(*a))
    edge.SetEnd(point(*b))
    edge.SetLayer(pcbnew.Edge_Cuts)
    edge.SetWidth(MM(0.05))
    board.Add(edge)


def place_connector(board, library, name, reference, value, x, y, nets):
    path = FOOTPRINTS / f"{library}.pretty"
    fp = pcbnew.FootprintLoad(str(path), name)
    if fp is None:
        raise RuntimeError(f"Footprint not found: {path / name}")
    fp.SetReference(reference)
    fp.SetValue(value)
    fp.SetPosition(point(x, y))
    fp.SetOrientationDegrees(0)
    fp.Reference().SetLayer(pcbnew.F_Fab)
    fp.Value().SetVisible(False)
    for pad in fp.Pads():
        pad_no = pad.GetNumber()
        if pad_no in nets:
            pad.SetNet(nets[pad_no])
    board.Add(fp)
    return fp


def main():
    board = pcbnew.BOARD()
    board.SetCopperLayerCount(2)
    board.GetDesignSettings().SetBoardThickness(MM(1.6))
    board.GetDesignSettings().SetAuxOrigin(point(3.5, 21.5))

    net_gnd = pcbnew.NETINFO_ITEM(board, "GND")
    net_5v = pcbnew.NETINFO_ITEM(board, "+5V_BEC")
    net_fc_tx = pcbnew.NETINFO_ITEM(board, "FC_TX4_TO_SENSOR_RX")
    net_fc_rx = pcbnew.NETINFO_ITEM(board, "SENSOR_TX_TO_FC_RX4")
    for net in (net_gnd, net_5v, net_fc_tx, net_fc_rx):
        board.Add(net)

    gh4_name = "JST_GH_BM04B-GHS-TBT_1x04-1MP_P1.25mm_Vertical"
    gh3_name = "JST_GH_BM03B-GHS-TBT_1x03-1MP_P1.25mm_Vertical"
    gh2_name = "JST_GH_BM02B-GHS-TBT_1x02-1MP_P1.25mm_Vertical"
    # Sensor connector: 1=+5V, 2=RXD, 3=TXD, 4=GND.
    j1 = place_connector(
        board, "Connector_JST", gh4_name, "J1", "TFmini-S",
        10.0, 5.0,
        {"1": net_5v, "2": net_fc_tx, "3": net_fc_rx, "4": net_gnd},
    )
    # UART harness: pin 1 is intentionally NC; 2=TX4, 3=RX4, 4=GND.
    j2 = place_connector(
        board, "Connector_JST", gh4_name, "J2", "UART4 harness",
        10.0, 17.5,
        {"2": net_fc_tx, "3": net_fc_rx, "4": net_gnd},
    )
    # ESC BEC input: 1=+5V, 2=GND.
    j3 = place_connector(
        board, "Connector_JST", gh2_name, "J3", "5V BEC input",
        18.0, 11.0,
        {"1": net_5v, "2": net_gnd},
    )

    # UART nets and the FC/sensor ground are straight-through.
    for x, net in ((9.375, net_fc_tx), (10.625, net_fc_rx), (11.875, net_gnd)):
        add_track(board, net, pcbnew.F_Cu, (x, 6.95), (x, 19.45), 0.25)

    # BEC positive routes on the back layer between vias to avoid UART pads.
    add_track(board, net_5v, pcbnew.F_Cu, (17.375, 12.95), (17.375, 12.0), 0.5)
    add_via(board, net_5v, (17.375, 12.0))
    add_track(board, net_5v, pcbnew.B_Cu, (17.375, 12.0), (8.125, 12.0), 0.5)
    add_via(board, net_5v, (8.125, 12.0))
    add_track(board, net_5v, pcbnew.F_Cu, (8.125, 12.0), (8.125, 6.95), 0.5)

    # Common ground from the BEC joins the sensor/FC ground through the back layer.
    add_track(board, net_gnd, pcbnew.F_Cu, (18.625, 12.95), (18.625, 15.5), 0.5)
    add_via(board, net_gnd, (18.625, 15.5))
    add_track(board, net_gnd, pcbnew.B_Cu, (18.625, 15.5), (11.875, 15.5), 0.5)
    add_via(board, net_gnd, (11.875, 15.5))

    add_edge(board, (3.5, 1.5), (24.5, 1.5))
    add_edge(board, (24.5, 1.5), (24.5, 21.5))
    add_edge(board, (24.5, 21.5), (3.5, 21.5))
    add_edge(board, (3.5, 21.5), (3.5, 1.5))
    pcbnew.SaveBoard(str(ROOT / "TFminiS_UART4_Interface.kicad_pcb"), board)


if __name__ == "__main__":
    main()
