"""Tahap 2 - menambah data fashion_tubes sampai 1 juta transaksi (jalankan setelah schema.sql)."""
import itertools
import os
import random
import time
from datetime import date, timedelta
from getpass import getpass

import bcrypt
import mysql.connector

TARGET_PRODUK = 3_000
TARGET_TRANSAKSI = 1_000_000
JML_PENGGUNA = {"admin": 1, "manajer": 1, "operator": 10}
BATCH = 5_000
DB = "fashion_tubes"

random.seed(42)


def isi(cur, conn, sql, baris):
    """Masukkan data per 5.000 baris supaya cepat."""
    it = iter(baris)
    while potongan := list(itertools.islice(it, BATCH)):
        cur.executemany(sql, potongan)
        conn.commit()


def satu_kolom(cur, sql):
    cur.execute(sql)
    return [r[0] for r in cur.fetchall()]


def bobot_menurun(n):
    """Bobot tidak rata: sebagian kecil jauh lebih sering terpilih."""
    b = [1 / (i + 10) ** 0.8 for i in range(n)]
    random.shuffle(b)
    return list(itertools.accumulate(b))


def main():
    password = os.getenv("DB_PASSWORD")
    if password is None:
        password = getpass("Password MySQL root (Enter kalau kosong): ")
    kunci = os.getenv("APP_AES_KEY") or getpass("Kunci enkripsi (ingat baik-baik): ")
    if not kunci:
        raise SystemExit("Kunci enkripsi tidak boleh kosong.")

    conn = mysql.connector.connect(
        host=os.getenv("DB_HOST", "127.0.0.1"), port=int(os.getenv("DB_PORT", "3306")),
        user=os.getenv("DB_USER", "root"), password=password, database=DB)
    cur = conn.cursor()

    # Hanya boleh jalan pada data yang baru disalin dari fashion_indexing
    awal = [satu_kolom(cur, f"SELECT COUNT(*) FROM {t}")[0]
            for t in ("pelanggan", "produk_pakaian", "transaksi_pembelian", "pengguna")]
    if awal != [3_000, 1_000, 10_000, 0]:
        raise SystemExit(f"Isi tabel {awal} bukan kondisi awal. Tidak ada yang diubah.")

    mulai = time.time()
    catatan = []

    def selesai(nama, t0):
        catatan.append(f"{nama:22s} {time.time() - t0:8.1f} detik")
        print(catatan[-1], flush=True)

    # 1. isi no_hp pelanggan (terenkripsi)
    t0 = time.time()
    for n, id_pel in enumerate(satu_kolom(cur, "SELECT id_pelanggan FROM pelanggan"), 1):
        cur.execute("UPDATE pelanggan SET no_hp = AES_ENCRYPT(%s,%s) WHERE id_pelanggan = %s",
                    ("08" + str(random.randint(10**9, 10**10 - 1)), kunci, id_pel))
    conn.commit()
    selesai("no_hp pelanggan", t0)

    # 2. tambah produk (gaya nama mengikuti data lama: "Nama 0001")
    t0 = time.time()
    model = sorted({n.rsplit(" ", 1)[0] for n in satu_kolom(cur, "SELECT nama_produk FROM produk_pakaian")})
    kategori = satu_kolom(cur, "SELECT DISTINCT kategori FROM produk_pakaian ORDER BY 1")
    ukuran = satu_kolom(cur, "SELECT DISTINCT ukuran FROM produk_pakaian ORDER BY 1")
    warna = satu_kolom(cur, "SELECT DISTINCT warna FROM produk_pakaian ORDER BY 1")
    isi(cur, conn, "INSERT INTO produk_pakaian VALUES (%s,%s,%s,%s,%s,%s,%s)",
        [(i, f"{random.choice(model)} {i:04d}", random.choice(kategori), random.choice(ukuran),
          random.choice(warna), random.randint(75, 750) * 1000, random.randint(10, 150))
         for i in range(1_001, TARGET_PRODUK + 1)])
    selesai("produk_pakaian", t0)

    # 3. pengguna (satu hash per role; password contoh = <role>123)
    t0 = time.time()
    pengguna = []
    for role, n in JML_PENGGUNA.items():
        h = bcrypt.hashpw(f"{role}123".encode(), bcrypt.gensalt()).decode()
        pengguna += [(f"{role}{i}", h, role) for i in range(1, n + 1)]
    isi(cur, conn, "INSERT INTO pengguna (username,password_hash,role) VALUES (%s,%s,%s)", pengguna)
    selesai("pengguna", t0)

    # 4. transaksi tambahan sampai 1.000.000
    t0 = time.time()
    cur.execute("SELECT id_produk, harga FROM produk_pakaian")
    harga = dict(cur.fetchall())
    n = TARGET_TRANSAKSI - 10_000
    hari = [date(2024, 1, 1) + timedelta(d) for d in range((date(2026, 11, 30) - date(2024, 1, 1)).days + 1)]
    musim = {3: 2.0, 4: 1.6, 6: 1.2, 11: 1.3, 12: 1.7}
    tanggal = sorted(random.choices(hari, [musim.get(h.month, 1.0) for h in hari], k=n))
    id_pel = random.choices(range(1, 3_001), cum_weights=bobot_menurun(3_000), k=n)
    id_prod = random.choices(range(1, TARGET_PRODUK + 1), cum_weights=bobot_menurun(TARGET_PRODUK), k=n)
    jumlah = random.choices([1, 2, 3, 4, 5], [50, 27, 13, 6, 4], k=n)
    isi(cur, conn, "INSERT INTO transaksi_pembelian VALUES (%s,%s,%s,%s,%s,%s)",
        ((10_001 + i, id_pel[i], id_prod[i], jumlah[i], jumlah[i] * harga[id_prod[i]], tanggal[i])
         for i in range(n)))
    selesai("transaksi_pembelian", t0)

    # Bukti: jumlah baris dan ukuran tabel
    catatan.append(f"{'TOTAL':22s} {time.time() - mulai:8.1f} detik\n")
    nama_tabel = ["pelanggan", "produk_pakaian", "transaksi_pembelian", "pengguna", "audit_log"]
    for t in nama_tabel:
        cur.execute(f"ANALYZE TABLE {t}")
        cur.fetchall()
    catatan.append(f"{'tabel':22s} {'COUNT(*)':>10s} {'data (MB)':>10s} {'index (MB)':>11s}")
    for t in nama_tabel:
        jml = satu_kolom(cur, f"SELECT COUNT(*) FROM {t}")[0]
        cur.execute("SELECT data_length, index_length FROM information_schema.TABLES "
                    "WHERE table_schema=%s AND table_name=%s", (DB, t))
        data, indeks = cur.fetchone()
        catatan.append(f"{t:22s} {jml:10d} {data / 1048576:10.2f} {indeks / 1048576:11.2f}")
    hasil = "\n".join(catatan)
    print("\n" + hasil)
    with open("hasil_generator.txt", "w") as f:
        f.write(hasil + "\n")


if __name__ == "__main__":
    main()
