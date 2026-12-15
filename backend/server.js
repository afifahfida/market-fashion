const path = require('path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const db = require('./db');

const KUNCI = process.env.AES_KEY;
const PER_HALAMAN = 20;
const app = express();

app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'strict', maxAge: 2 * 60 * 60 * 1000 },
}));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ---------- alat bantu ----------
class Salah extends Error {
  constructor(pesan, status = 400) { super(pesan); this.status = status; }
}

// Hanya pengguna yang sudah login dengan role tertentu yang boleh lewat
const boleh = (...roles) => (req, res, next) => {
  if (!req.session.user) return res.status(401).json({ error: 'Silakan login dulu' });
  if (!roles.includes(req.session.user.role)) return res.status(403).json({ error: 'Akses ditolak untuk role ini' });
  next();
};

// Validasi input
function angka(nilai, nama, min = 1, maks = 2147483647) {
  const n = Number(nilai);
  if (!Number.isInteger(n) || n < min || n > maks) throw new Salah(`${nama} harus angka ${min} sampai ${maks}`);
  return n;
}
function teks(nilai, nama, maks) {
  const t = String(nilai ?? '').trim();
  if (!t || t.length > maks) throw new Salah(`${nama} wajib diisi (maksimal ${maks} huruf)`);
  return t;
}
function tanggal(nilai, nama) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nilai) || Number.isNaN(Date.parse(nilai))) throw new Salah(`${nama} tidak valid`);
  return nilai;
}

// Ambil 1 halaman. Diambil 21 baris untuk tahu apakah masih ada halaman berikutnya
// (tanpa COUNT(*) yang berat pada 1 juta baris).
async function halaman(sql, params, page) {
  const p = angka(page || 1, 'Halaman', 1, 100000);
  const [rows] = await db.execute(`${sql} LIMIT ${PER_HALAMAN + 1} OFFSET ${(p - 1) * PER_HALAMAN}`, params);
  return { data: rows.slice(0, PER_HALAMAN), page: p, adaLagi: rows.length > PER_HALAMAN };
}

// Jalankan perubahan dalam satu transaksi, dan catat siapa pelakunya untuk audit_log
async function ubahData(req, kerja) {
  const conn = await db.getConnection();
  try {
    await conn.query('SET @app_user = ?', [req.session.user.username]);
    await conn.beginTransaction();
    const hasil = await kerja(conn);
    await conn.commit();
    return hasil;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// ---------- login ----------
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  
  const [rows] = await db.execute(
    'SELECT id, username, password_hash, role FROM pengguna WHERE username = ?', [String(username || '')]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(String(password || ''), user.password_hash))) {
    throw new Salah('Username atau password salah', 401);
  }
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Gagal membuat sesi' });
    req.session.user = { id: user.id, username: user.username, role: user.role };
    res.json(req.session.user);
  });
});
app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', (req, res) => res.json(req.session.user || null));

// ---------- pencarian pada tabel besar ----------
app.get('/api/transaksi', boleh('admin', 'operator', 'manajer'), async (req, res) => {
  const q = req.query;
  const syarat = [];
  const params = [];
  if (q.id_pelanggan) { syarat.push('t.id_pelanggan = ?'); params.push(angka(q.id_pelanggan, 'ID pelanggan')); }
  if (q.id_produk) { syarat.push('t.id_produk = ?'); params.push(angka(q.id_produk, 'ID produk')); }
  if (q.dari) { syarat.push('t.tanggal_transaksi >= ?'); params.push(tanggal(q.dari, 'Tanggal awal')); }
  if (q.sampai) { syarat.push('t.tanggal_transaksi <= ?'); params.push(tanggal(q.sampai, 'Tanggal akhir')); }

  // Urutan dipilih sesuai indeks yang tersedia supaya tetap cepat
  let urut = 't.id_transaksi DESC';
  if (q.id_pelanggan) urut = 't.tanggal_transaksi DESC, t.id_transaksi DESC';
  else if (!q.id_produk && (q.dari || q.sampai)) urut = 't.tanggal_transaksi DESC, t.total_harga DESC, t.id_transaksi DESC';

  const where = syarat.length ? `WHERE ${syarat.join(' AND ')}` : '';
  res.json(await halaman(
    `SELECT t.id_transaksi, t.tanggal_transaksi, p.nama_pelanggan, pr.nama_produk, t.jumlah, t.total_harga
       FROM transaksi_pembelian t
       JOIN pelanggan p ON p.id_pelanggan = t.id_pelanggan
       JOIN produk_pakaian pr ON pr.id_produk = t.id_produk
      ${where} ORDER BY ${urut}`, params, q.page));
});

// ---------- fitur transaksi: pemesanan (mengubah 2 tabel sekaligus) ----------
app.post('/api/pesan', boleh('admin', 'operator'), async (req, res) => {
  const b = req.body || {};
  const idPelanggan = angka(b.id_pelanggan, 'ID pelanggan');
  const idProduk = angka(b.id_produk, 'ID produk');
  const jumlah = angka(b.jumlah, 'Jumlah', 1, 100);

  const hasil = await ubahData(req, async (conn) => {
    // FOR UPDATE: baris produk dikunci agar stok tidak dipakai dua orang bersamaan
    const [[produk]] = await conn.execute(
      'SELECT harga, stok FROM produk_pakaian WHERE id_produk = ? FOR UPDATE', [idProduk]);
    if (!produk) throw new Salah('Produk tidak ditemukan', 404);
    if (produk.stok < jumlah) throw new Salah(`Stok tidak cukup (sisa ${produk.stok})`, 409);
    const [[pelanggan]] = await conn.execute(
      'SELECT id_pelanggan FROM pelanggan WHERE id_pelanggan = ?', [idPelanggan]);
    if (!pelanggan) throw new Salah('Pelanggan tidak ditemukan', 404);

    await conn.execute('UPDATE produk_pakaian SET stok = stok - ? WHERE id_produk = ?', [jumlah, idProduk]);
    const [ins] = await conn.execute(
      `INSERT INTO transaksi_pembelian (id_pelanggan, id_produk, jumlah, total_harga, tanggal_transaksi)
       SELECT ?, id_produk, ?, harga * ?, CURDATE() FROM produk_pakaian WHERE id_produk = ?`,
      [idPelanggan, jumlah, jumlah, idProduk]);
    return { id_transaksi: ins.insertId, total_harga: Number(produk.harga) * jumlah, sisa_stok: produk.stok - jumlah };
  });
  res.status(201).json(hasil);
});

// ---------- CRUD produk ----------
const isiProduk = (b) => [
  teks(b.nama_produk, 'Nama produk', 100), teks(b.kategori, 'Kategori', 50),
  teks(b.ukuran, 'Ukuran', 10), teks(b.warna, 'Warna', 30),
  angka(b.harga, 'Harga', 1, 1000000000), angka(b.stok, 'Stok', 0, 1000000),
];

app.get('/api/produk', boleh('admin', 'operator', 'manajer'), async (req, res) => {
  res.json(await halaman(
    `SELECT id_produk, nama_produk, kategori, ukuran, warna, harga, stok FROM produk_pakaian
      WHERE nama_produk LIKE ? ORDER BY id_produk DESC`, [`%${req.query.cari || ''}%`], req.query.page));
});
app.post('/api/produk', boleh('admin'), async (req, res) => {
  const nilai = isiProduk(req.body || {});
  const id = await ubahData(req, async (c) => (await c.execute(
    'INSERT INTO produk_pakaian (nama_produk,kategori,ukuran,warna,harga,stok) VALUES (?,?,?,?,?,?)', nilai))[0].insertId);
  res.status(201).json({ id });
});
app.put('/api/produk/:id', boleh('admin'), async (req, res) => {
  const nilai = isiProduk(req.body || {});
  const id = angka(req.params.id, 'ID');
  const [h] = await ubahData(req, (c) => c.execute(
    'UPDATE produk_pakaian SET nama_produk=?,kategori=?,ukuran=?,warna=?,harga=?,stok=? WHERE id_produk=?', [...nilai, id]));
  if (!h.affectedRows) throw new Salah('Produk tidak ditemukan', 404);
  res.json({ ok: true });
});
app.delete('/api/produk/:id', boleh('admin'), async (req, res) => {
  const [h] = await ubahData(req, (c) => c.execute(
    'DELETE FROM produk_pakaian WHERE id_produk=?', [angka(req.params.id, 'ID')]));
  if (!h.affectedRows) throw new Salah('Produk tidak ditemukan', 404);
  res.json({ ok: true });
});

// ---------- CRUD pelanggan ----------
function isiPelanggan(b) {
  const jk = teks(b.jenis_kelamin, 'Jenis kelamin', 20);
  if (!['Laki-laki', 'Perempuan'].includes(jk)) throw new Salah('Jenis kelamin: Laki-laki atau Perempuan');
  const hp = teks(b.no_hp, 'No HP', 15);
  if (!/^08\d{8,13}$/.test(hp)) throw new Salah('No HP harus diawali 08 dan berupa angka');
  return [teks(b.nama_pelanggan, 'Nama', 100), jk, teks(b.kota, 'Kota', 50), angka(b.umur, 'Umur', 10, 100), hp, KUNCI];
}

app.get('/api/pelanggan', boleh('admin', 'operator'), async (req, res) => {
  res.json(await halaman(
    `SELECT id_pelanggan, nama_pelanggan, jenis_kelamin, kota, umur,
            CAST(AES_DECRYPT(no_hp, ?) AS CHAR) AS no_hp
       FROM pelanggan WHERE nama_pelanggan LIKE ? ORDER BY id_pelanggan DESC`,
    [KUNCI, `%${req.query.cari || ''}%`], req.query.page));
});
app.post('/api/pelanggan', boleh('admin'), async (req, res) => {
  const nilai = isiPelanggan(req.body || {});
  const id = await ubahData(req, async (c) => (await c.execute(
    'INSERT INTO pelanggan (nama_pelanggan,jenis_kelamin,kota,umur,no_hp) VALUES (?,?,?,?,AES_ENCRYPT(?,?))', nilai))[0].insertId);
  res.status(201).json({ id });
});
app.put('/api/pelanggan/:id', boleh('admin'), async (req, res) => {
  const nilai = isiPelanggan(req.body || {});
  const id = angka(req.params.id, 'ID');
  const [h] = await ubahData(req, (c) => c.execute(
    'UPDATE pelanggan SET nama_pelanggan=?,jenis_kelamin=?,kota=?,umur=?,no_hp=AES_ENCRYPT(?,?) WHERE id_pelanggan=?', [...nilai, id]));
  if (!h.affectedRows) throw new Salah('Pelanggan tidak ditemukan', 404);
  res.json({ ok: true });
});
app.delete('/api/pelanggan/:id', boleh('admin'), async (req, res) => {
  const [h] = await ubahData(req, (c) => c.execute(
    'DELETE FROM pelanggan WHERE id_pelanggan=?', [angka(req.params.id, 'ID')]));
  if (!h.affectedRows) throw new Salah('Pelanggan tidak ditemukan', 404);
  res.json({ ok: true });
});

// ---------- laporan / agregasi ----------
app.get('/api/laporan', boleh('admin', 'manajer'), async (req, res) => {
  const tahun = angka(req.query.tahun || 2025, 'Tahun', 2000, 2100);
  const rentang = [`${tahun}-01-01`, `${tahun}-12-31`];
  const [bulanan] = await db.execute(
    `SELECT MONTH(tanggal_transaksi) AS bulan, COUNT(*) AS jumlah_transaksi, SUM(total_harga) AS total
       FROM transaksi_pembelian WHERE tanggal_transaksi BETWEEN ? AND ?
      GROUP BY MONTH(tanggal_transaksi) ORDER BY bulan`, rentang);
  const [top] = await db.execute(
    `SELECT pr.id_produk, pr.nama_produk, x.terjual
       FROM (SELECT id_produk, SUM(jumlah) AS terjual FROM transaksi_pembelian
              WHERE tanggal_transaksi BETWEEN ? AND ?
              GROUP BY id_produk ORDER BY terjual DESC LIMIT 10) x
       JOIN produk_pakaian pr ON pr.id_produk = x.id_produk
      ORDER BY x.terjual DESC`, rentang);
  res.json({ tahun, bulanan, top });
});

// ---------- penanganan error ----------
app.use((err, req, res, next) => {
  if (err instanceof Salah) return res.status(err.status).json({ error: err.message });
  if (err.errno === 1451) return res.status(409).json({ error: 'Tidak bisa dihapus: data ini sudah punya transaksi' });
  if (err.errno === 3819) return res.status(400).json({ error: 'Data melanggar aturan database' });
  console.error(err);
  res.status(err.status || 500).json({ error: 'Terjadi kesalahan di server' });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, (err) => {
  if (err) { console.error('Server gagal jalan:', err.message); process.exit(1); }
  console.log(`Buka http://localhost:${port}`);
});
