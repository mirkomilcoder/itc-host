from mirkomil import collectors as c

STAT_1 = "cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 0 0 1 0 0 0 0 0 0\n"
STAT_2 = "cpu  200 0 100 1100 100 0 0 0 0 0\n"

MEMINFO = """MemTotal:        8000000 kB
MemFree:          500000 kB
MemAvailable:    6000000 kB
SwapTotal:       2000000 kB
SwapFree:        1500000 kB
HugePages_Total:       0
"""

NETDEV = """Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999 0 0 0 0 0 0 0 999 0 0 0 0 0 0 0
  eth0: 1000 0 0 0 0 0 0 0 300 0 0 0 0 0 0 0
docker0: 5000 0 0 0 0 0 0 0 5000 0 0 0 0 0 0 0
vethab12: 7000 0 0 0 0 0 0 0 7000 0 0 0 0 0 0 0
  wlan0: 24 0 0 0 0 0 0 0 76 0 0 0 0 0 0 0
"""


def test_cpu_percent_from_two_samples():
    a, b = c.read_cpu_times(STAT_1), c.read_cpu_times(STAT_2)
    total = (200 + 100 + 1100 + 100) - (100 + 50 + 800 + 50)
    idle = (1100 + 100) - (800 + 50)
    assert abs(c.cpu_percent(a, b) - (1 - idle / total) * 100) < 1e-9


def test_cpu_percent_no_time_passed():
    a = c.read_cpu_times(STAT_1)
    assert c.cpu_percent(a, a) is None


def test_meminfo_used_is_total_minus_available():
    m = c.meminfo(MEMINFO)
    assert m["total"] == 8000000 * 1024
    assert m["used"] == (8000000 - 6000000) * 1024
    assert m["swap_used"] == 500000 * 1024


def test_meminfo_ram_and_swap_fields():
    m = c.meminfo(MEMINFO)
    assert m["available"] == 6000000 * 1024
    assert m["swap_total"] == 2000000 * 1024
    assert m["swap_free"] == 1500000 * 1024
    assert m["swap_used"] + m["swap_free"] == m["swap_total"]


def test_meminfo_swap_disabled():
    m = c.meminfo("MemTotal: 1000 kB\nMemAvailable: 400 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n")
    assert (m["swap_total"], m["swap_used"], m["swap_free"]) == (0, 0, 0)
    assert m["used"] == 600 * 1024


def test_meminfo_swap_full_and_ram_full():
    m = c.meminfo("MemTotal: 1000 kB\nMemAvailable: 0 kB\nSwapTotal: 500 kB\nSwapFree: 0 kB\n")
    assert m["used"] == m["total"] == 1000 * 1024
    assert m["swap_used"] == m["swap_total"] == 500 * 1024


def test_meminfo_missing_fields_are_never_negative():
    # no MemAvailable: old-kernel fallback MemFree + Buffers + Cached
    m = c.meminfo("MemTotal: 1000 kB\nMemFree: 100 kB\nBuffers: 50 kB\nCached: 250 kB\n")
    assert m["available"] == 400 * 1024 and m["used"] == 600 * 1024
    assert m["swap_total"] == m["swap_used"] == 0
    # no free figure at all: RAM is unknown, not "100% used"
    m = c.meminfo("MemTotal: 1000 kB\nSwapTotal: 500 kB\n")
    assert m["total"] == m["used"] == 0
    assert m["swap_total"] == m["swap_used"] == 0  # SwapFree missing -> unknown, not "full"
    # empty / garbage input
    assert c.meminfo("") == {"total": 0, "available": 0, "used": 0, "swap_total": 0, "swap_used": 0, "swap_free": 0}
    assert c.meminfo("MemTotal: abc kB\n")["total"] == 0


def test_meminfo_large_values():
    tb = 4 * 1024 ** 3  # 4 TiB in kB
    m = c.meminfo(f"MemTotal: {tb} kB\nMemAvailable: {tb // 2} kB\nSwapTotal: {tb} kB\nSwapFree: {tb} kB\n")
    assert m["total"] == 4 * 1024 ** 4 and m["used"] == 2 * 1024 ** 4
    assert m["swap_used"] == 0


def test_net_bytes_skips_virtual_interfaces():
    assert c.net_bytes(NETDEV) == (1000 + 24, 300 + 76)


def test_mem_installed_counts_online_blocks(tmp_path):
    (tmp_path / "block_size_bytes").write_text("8000000\n")  # 128 MiB, hex like the kernel writes it
    for i, state in enumerate(["1"] * 64 + ["0"]):
        d = tmp_path / f"memory{i}"
        d.mkdir()
        (d / "online").write_text(state + "\n")
    assert c.mem_installed(tmp_path) == 8 * 1024 ** 3
    assert c.mem_installed(tmp_path / "missing") is None
