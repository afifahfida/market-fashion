// Frontend: hanya antarmuka. Semua data diambil dari backend lewat /api
const $ = (s) => document.querySelector(s);
let user = null;

function el(tag, teks, attr = {}) {
  const e = document.createElement(tag);
  if (teks !== null && teks !== undefined) e.textContent = teks;   // textContent mencegah XSS
  Object.assign(e, attr);
  return e;
}
const info = (teks, gagal) => { $('#pesan').textContent = teks; $('#pesan').style.color = gagal ? '#b3261e' : '#1b7f46'; };

async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { info(data.error || 'Gagal', true); throw new Error(data.error); }
  return data;
}

function tabel(rows, aksi) {
  if (!rows.length) return el('p', 'Tidak ada data.');
  const t = el('table');
  const kepala = t.insertRow();
  Object.keys(rows[0]).forEach((k) => kepala.append(el('th', k.replaceAll('_', ' '))));
  rows.forEach((r) => {
    const tr = t.insertRow();
    Object.values(r).forEach((v) => tr.append(el('td', v)));
    if (aksi) { const td = tr.insertCell(); aksi.forEach(([nama, fn]) => td.append(el('button', nama, { className: 'abu', onclick: () => fn(r) }))); }
  });
  return t;
}

function formulir(kolom, tombol, saatKirim) {
  const f = el('form', null, { className: 'kartu' });
  kolom.forEach(([name, label, type = 'text']) => f.append(el('input', null, { name, placeholder: label, type })));
  f.append(el('button', tombol));
  f.onsubmit = async (ev) => { ev.preventDefault(); info(''); await saatKirim(Object.fromEntries(new FormData(f)), f); };
  return f;
}

// Daftar berhalaman, dipakai untuk transaksi, produk, dan pelanggan
function daftar(url, filter, aksi) {
  const wadah = el('div', null, { className: 'kartu' });
  let q = {};
  async function muat(page) {
    const d = await api(`${url}?${new URLSearchParams({ ...q, page })}`);
    const prev = el('button', 'Sebelumnya', { className: 'abu', disabled: page === 1, onclick: () => muat(page - 1) });
    const next = el('button', 'Berikutnya', { className: 'abu', disabled: !d.adaLagi, onclick: () => muat(page + 1) });
    wadah.replaceChildren(tabel(d.data, aksi), prev, el('span', ` Halaman ${page} `), next);
  }
  const cari = formulir(filter, 'Cari', async (nilai) => { q = nilai; await muat(1); });
  muat(1);
  return { cari, wadah, muatUlang: () => muat(1) };
}

// Halaman kelola (CRUD) untuk produk dan pelanggan
function kelola(url, idKolom, kolom) {
  let idUbah = null;
  let form = null;
  const admin = user.role === 'admin';
  const aksi = admin ? [
    ['Ubah', (r) => { idUbah = r[idKolom]; kolom.forEach(([k]) => { form.elements[k].value = r[k]; }); info(`Mengubah ID ${idUbah}`); }],
    ['Hapus', async (r) => { if (!confirm(`Hapus ID ${r[idKolom]}?`)) return; await api(`${url}/${r[idKolom]}`, 'DELETE'); info('Data dihapus'); d.muatUlang(); }],
  ] : null;
  const d = daftar(url, [['cari', 'Cari nama']], aksi);
  const bagian = [d.cari, d.wadah];
  if (admin) {
    form = formulir(kolom, 'Simpan', async (nilai, f) => {
      await api(idUbah ? `${url}/${idUbah}` : url, idUbah ? 'PUT' : 'POST', nilai);
      info(idUbah ? 'Data diubah' : 'Data ditambahkan');
      idUbah = null; f.reset(); d.muatUlang();
    });
    bagian.unshift(el('h3', 'Tambah / ubah'), form);
  }
  return bagian;
}

const HALAMAN = {
  Transaksi: { role: ['admin', 'operator', 'manajer'], buat: () => {
    const d = daftar('/api/transaksi', [['id_pelanggan', 'ID pelanggan', 'number'], ['id_produk', 'ID produk', 'number'],
      ['dari', 'Dari', 'date'], ['sampai', 'Sampai', 'date']]);
    return [d.cari, d.wadah];
  } },
  Pemesanan: { role: ['admin', 'operator'], buat: () => [formulir(
    [['id_pelanggan', 'ID pelanggan', 'number'], ['id_produk', 'ID produk', 'number'], ['jumlah', 'Jumlah', 'number']],
    'Buat pesanan', async (nilai, f) => {
      const h = await api('/api/pesan', 'POST', nilai);
      info(`Transaksi ${h.id_transaksi} tersimpan. Total Rp${h.total_harga.toLocaleString('id-ID')}, sisa stok ${h.sisa_stok}`);
      f.reset();
    })] },
  Produk: { role: ['admin', 'operator', 'manajer'], buat: () => kelola('/api/produk', 'id_produk',
    [['nama_produk', 'Nama'], ['kategori', 'Kategori'], ['ukuran', 'Ukuran'], ['warna', 'Warna'], ['harga', 'Harga'], ['stok', 'Stok', 'number']]) },
  Pelanggan: { role: ['admin', 'operator'], buat: () => kelola('/api/pelanggan', 'id_pelanggan',
    [['nama_pelanggan', 'Nama'], ['jenis_kelamin', 'Laki-laki / Perempuan'], ['kota', 'Kota'], ['umur', 'Umur', 'number'], ['no_hp', 'No HP']]) },
  Laporan: { role: ['admin', 'manajer'], buat: () => {
    const hasil = el('div', null, { className: 'kartu' });
    const muat = async ({ tahun }) => {
      const d = await api(`/api/laporan?tahun=${encodeURIComponent(tahun)}`);
      hasil.replaceChildren(el('h3', `Total penjualan per bulan ${d.tahun}`), tabel(d.bulanan), el('h3', '10 produk terlaris'), tabel(d.top));
    };
    const f = formulir([['tahun', 'Tahun (mis. 2025)', 'number']], 'Tampilkan', muat);
    muat({ tahun: 2025 });
    return [f, hasil];
  } },
};

function tampilkan() {
  $('#login').hidden = !!user;
  $('#keluar').hidden = !user;
  $('#siapa').textContent = user ? `${user.username} (${user.role})` : '';
  $('#menu').replaceChildren();
  $('#isi').replaceChildren();
  if (!user) return;
  Object.entries(HALAMAN).filter(([, h]) => h.role.includes(user.role)).forEach(([nama, h]) => {
    $('#menu').append(el('button', nama, { onclick: () => { info(''); $('#isi').replaceChildren(el('h2', nama), ...h.buat()); } }));
  });
  $('#menu').firstChild.click();
}

$('#login').onsubmit = async (ev) => {
  ev.preventDefault();
  user = await api('/api/login', 'POST', Object.fromEntries(new FormData(ev.target)));
  ev.target.reset(); info(''); tampilkan();
};
$('#keluar').onclick = async () => { await api('/api/logout', 'POST'); user = null; info(''); tampilkan(); };
api('/api/me').then((u) => { user = u; tampilkan(); });
