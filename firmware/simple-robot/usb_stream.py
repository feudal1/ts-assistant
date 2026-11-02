"""Continuous JPEG frames over the USB REPL; camera initializes once per session."""
import binascii
import sys
import time
from camera import Camera, FrameSize, PixelFormat

try:
    from camera import GrabMode
except ImportError:
    GrabMode = None

_kwargs = dict(
    data_pins=[11, 9, 8, 10, 12, 18, 17, 16],
    vsync_pin=6,
    href_pin=7,
    pclk_pin=13,
    xclk_pin=15,
    sda_pin=4,
    scl_pin=5,
    powerdown_pin=-1,
    reset_pin=-1,
    pixel_format=PixelFormat.JPEG,
    frame_size=FrameSize.QVGA,
    fb_count=2,
    xclk_freq=10000000,
    jpeg_quality=12,
)
if GrabMode is not None:
    _kwargs["grab_mode"] = GrabMode.WHEN_EMPTY
cam = Camera(**_kwargs)
good = 0
empty_since = time.ticks_ms()
while True:
    frame = cam.capture()
    data = bytes(frame) if frame and len(frame) > 200 else None
    cam.free_buffer()
    if data:
        empty_since = time.ticks_ms()
        good += 1
        if good > 2:
            # Base64 keeps camera/REPL diagnostics separate from frame payloads.
            # The driver can return padding after EOI; trim it before transport.
            end = data.find(b"\xff\xd9")
            if data[:2] == b"\xff\xd8" and end > 0:
                data = data[:end + 2]
                encoded = binascii.b2a_base64(data).decode().strip()
                sys.stdout.write("ROBOT_FRAME:%d:%s\n" % (len(data), encoded))
    elif time.ticks_diff(time.ticks_ms(), empty_since) > 5000:
        raise RuntimeError("camera stopped returning frames")
    time.sleep(0.08)
