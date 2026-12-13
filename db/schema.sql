DROP DATABASE IF EXISTS fashion_tubes;
CREATE DATABASE fashion_tubes;
USE fashion_tubes;

CREATE TABLE pelanggan (
	id_pelanggan   INT AUTO_INCREMENT PRIMARY KEY,
	nama_pelanggan VARCHAR(100) NOT NULL,
	jenis_kelamin  VARCHAR(20)  NOT NULL,
	kota           VARCHAR(50)  NOT NULL,
	umur           INT          CHECK(umur BETWEEN 10 AND 100),
	no_hp          VARBINARY(64)
);

CREATE TABLE produk_pakaian (
	id_produk   INT AUTO_INCREMENT PRIMARY KEY,
	nama_produk VARCHAR(100)  NOT NULL,
	kategori    VARCHAR(50)   NOT NULL,
	ukuran      VARCHAR(10),
	warna       VARCHAR(30),
	harga       DECIMAL(12,2) NOT NULL CHECK(harga > 0),
	stok        INT           NOT NULL CHECK(stok >= 0)
);

CREATE TABLE transaksi_pembelian (
	id_transaksi      INT AUTO_INCREMENT PRIMARY KEY,
	id_pelanggan      INT           NOT NULL,
	id_produk         INT           NOT NULL,
	jumlah            INT           NOT NULL CHECK(jumlah > 0),
	total_harga       DECIMAL(12,2) NOT NULL,
	tanggal_transaksi DATE          NOT NULL,

	CONSTRAINT fk_transaksi_pelanggan
		FOREIGN KEY (id_pelanggan) REFERENCES pelanggan(id_pelanggan),
	CONSTRAINT fk_transaksi_produk
		FOREIGN KEY (id_produk) REFERENCES produk_pakaian(id_produk),

	INDEX idx_pelanggan_tanggal (id_pelanggan, tanggal_transaksi),
	INDEX idx_produk_jumlah     (id_produk, jumlah),
	INDEX idx_tanggal_total     (tanggal_transaksi, total_harga)
);

CREATE TABLE pengguna (
	id            INT AUTO_INCREMENT PRIMARY KEY,
	username      VARCHAR(30)  NOT NULL UNIQUE,
	password_hash VARCHAR(100) NOT NULL,
	role          ENUM('admin','operator','manajer') NOT NULL
);

CREATE TABLE audit_log (
	id    INT AUTO_INCREMENT PRIMARY KEY,
	waktu TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
	siapa VARCHAR(100),
	apa   VARCHAR(255)
);

INSERT INTO pelanggan (id_pelanggan, nama_pelanggan, jenis_kelamin, kota, umur)
SELECT id_pelanggan, nama_pelanggan, jenis_kelamin, kota, umur
FROM fashion_indexing.pelanggan;

INSERT INTO produk_pakaian (id_produk, nama_produk, kategori, ukuran, warna, harga, stok)
SELECT id_produk, nama_produk, kategori, ukuran, warna, harga, stok
FROM fashion_indexing.produk_pakaian;

INSERT INTO transaksi_pembelian (
	id_transaksi,
	id_pelanggan,
	id_produk,
	jumlah,
	total_harga,
	tanggal_transaksi
)
SELECT
	id_transaksi,
	id_pelanggan,
	id_produk,
	jumlah,
	total_harga,
	tanggal_transaksi
FROM fashion_indexing.transaksi_pembelian;

DELIMITER //

CREATE TRIGGER trg_audit_produk_after_update
AFTER UPDATE ON produk_pakaian
FOR EACH ROW
BEGIN
	INSERT INTO audit_log (siapa, apa)
	VALUES (
		COALESCE(@app_user, USER()),
		CONCAT(
			'produk ', OLD.id_produk,
			' harga ', OLD.harga,
			'->', NEW.harga,
			', stok ', OLD.stok,
			'->', NEW.stok
		)
	);
END //

CREATE TRIGGER trg_audit_pelanggan_after_delete
AFTER DELETE ON pelanggan
FOR EACH ROW
BEGIN
	INSERT INTO audit_log (siapa, apa)
	VALUES (
		COALESCE(@app_user, USER()),
		CONCAT('hapus pelanggan ', OLD.id_pelanggan)
	);
END //

DELIMITER ;