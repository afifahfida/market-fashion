// Jalankan SEKALI: membuat akun MySQL khusus aplikasi (bukan root) dan file .env
const fs = require('fs');
const crypto = require('crypto');
const readline = require('readline');
const mysql = require('mysql2/promise');

function tanya(teks) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return new Promise((selesai) => {
    rl.question(teks, (jawab) => { rl.close(); process.stdout.write('\n'); selesai(jawab); });
    rl._writeToOutput = () => {};          // ketikan password tidak ditampilkan
  });
}

async function main() {
  const rootPass = await tanya('Password MySQL root: ');
  const kunci = await tanya('Kunci enkripsi (yang dipakai saat generator): ');

  const root = await mysql.createConnection({
    host: '127.0.0.1', user: process.env.ADMIN_USER || 'root', password: rootPass,
    allowPublicKeyRetrieval: true,   // koneksi lokal saja
  });

  const [[cek]] = await root.query(
    'SELECT CAST(AES_DECRYPT(no_hp, ?) AS CHAR) AS hp FROM fashion_tubes.pelanggan LIMIT 1', [kunci]);
  if (!cek || !/^08\d+$/.test(cek.hp || '')) {
    await root.end();
    throw new Error('Kunci enkripsi salah (no_hp tidak bisa dibuka). Coba lagi.');
  }

  const appPass = 'Fz9!' + crypto.randomBytes(12).toString('hex');
  const hak = [
    ['SELECT, INSERT, UPDATE, DELETE', 'produk_pakaian'],
    ['SELECT, INSERT, UPDATE, DELETE', 'pelanggan'],
    ['SELECT, INSERT', 'transaksi_pembelian'],
    ['SELECT', 'pengguna'],
  ];
  for (const host of ['localhost', '127.0.0.1']) {
    const akun = `'app_fashion'@'${host}'`;
    await root.query(`CREATE USER IF NOT EXISTS ${akun} IDENTIFIED BY ?`, [appPass]);
    await root.query(`ALTER USER ${akun} IDENTIFIED BY ?`, [appPass]);
    for (const [izin, tabel] of hak) {
      await root.query(`GRANT ${izin} ON fashion_tubes.${tabel} TO ${akun}`);
    }
  }
  await root.end();

  const env = [
    'DB_HOST=127.0.0.1', 'DB_PORT=3306', 'DB_NAME=fashion_tubes',
    'DB_USER=app_fashion', `DB_PASSWORD=${appPass}`, 'DB_POOL=10',
    `AES_KEY=${JSON.stringify(kunci)}`,
    `SESSION_SECRET=${crypto.randomBytes(24).toString('hex')}`, 'PORT=3000',
  ].join('\n');
  fs.writeFileSync('.env', env + '\n');
  console.log('Berhasil. Akun app_fashion dibuat dan file .env tersimpan. Sekarang: npm start');
}

main().catch((e) => { console.error('Gagal:', e.message); process.exit(1); });
