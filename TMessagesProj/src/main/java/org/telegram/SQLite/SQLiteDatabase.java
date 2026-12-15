/*
 * Ghostgram SQLCipher-backed database wrapper.
 * Existing Telegram database call sites retain their legacy wrapper API.
 */
package org.telegram.SQLite;

import android.database.Cursor;

import org.telegram.messenger.ApplicationLoader;
import org.telegram.messenger.SecureKeyVault;
import org.telegram.messenger.UserConfig;

import net.zetetic.database.sqlcipher.SQLiteStatement;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.Arrays;

public class SQLiteDatabase {

    private static final String KEY_PURPOSE = "ghostgram-cache4-db-key-v1";
    private static final String KEY_FILE = "cache4.db.key";
    private static final String TEMP_SUFFIX = ".encrypted.tmp";
    private static final String BACKUP_SUFFIX = ".plaintext.bak";

    private final net.zetetic.database.sqlcipher.SQLiteDatabase database;
    private final int account;
    private final boolean created;
    private boolean inTransaction;
    private boolean isOpen = true;

    static {
        System.loadLibrary("sqlcipher");
    }

    public SQLiteDatabase(String fileName) throws SQLiteException {
        this(fileName, UserConfig.selectedAccount);
    }

    public SQLiteDatabase(String fileName, int account) throws SQLiteException {
        this.account = account;
        byte[] key = null;
        try {
            File databaseFile = new File(fileName);
            File parent = databaseFile.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                throw new IOException("Unable to create database directory");
            }

            key = loadOrCreateDatabaseKey(databaseFile, account);
            recoverInterruptedMigration(databaseFile, key);
            if (databaseFile.exists() && isPlaintextSQLite(databaseFile)) {
                migratePlaintextDatabase(databaseFile, key);
            } else if (databaseFile.exists() && !verifyEncryptedDatabase(databaseFile, key)) {
                throw new IOException("Database exists but cannot be authenticated with its Keystore key");
            }

            created = !databaseFile.exists();
            database = openEncryptedDatabase(databaseFile, key);
            executePragma(database, "PRAGMA cipher_memory_security = ON");
            executePragma(database, "PRAGMA secure_delete = ON");
            executePragma(database, "PRAGMA temp_store = MEMORY");
            executePragma(database, "PRAGMA journal_mode = WAL");
            executePragma(database, "PRAGMA journal_size_limit = 10485760");
        } catch (Exception e) {
            if (e instanceof SQLiteException) {
                throw (SQLiteException) e;
            }
            throw new SQLiteException("Unable to open encrypted Ghostgram database: " + e.getMessage());
        } finally {
            if (key != null) {
                Arrays.fill(key, (byte) 0);
            }
        }
    }

    private static byte[] loadOrCreateDatabaseKey(File databaseFile, int account) throws Exception {
        byte[] key = SecureKeyVault.readSecret(
                ApplicationLoader.applicationContext, account, KEY_PURPOSE, KEY_FILE);
        if (key != null) {
            if (key.length != 32) {
                Arrays.fill(key, (byte) 0);
                throw new IOException("Stored database key has an invalid length");
            }
            return key;
        }

        File temp = new File(databaseFile.getPath() + TEMP_SUFFIX);
        File backup = new File(databaseFile.getPath() + BACKUP_SUFFIX);
        if (databaseFile.exists() && !isPlaintextSQLite(databaseFile)) {
            throw new IOException("Database key is missing; refusing to overwrite or reset existing data");
        }
        if (!databaseFile.exists() && temp.exists() && !backup.exists()) {
            throw new IOException("Migration key is missing; refusing to discard the only encrypted database copy");
        }
        if (backup.exists() && !isPlaintextSQLite(backup)) {
            throw new IOException("Migration backup key is missing; refusing to discard the backup");
        }

        key = new byte[32];
        new SecureRandom().nextBytes(key);
        SecureKeyVault.storeSecret(
                ApplicationLoader.applicationContext, account, KEY_PURPOSE, KEY_FILE, key);
        return key;
    }

    private static boolean isPlaintextSQLite(File file) throws IOException {
        if (!file.isFile() || file.length() < 16) {
            return false;
        }
        byte[] header = new byte[16];
        try (FileInputStream input = new FileInputStream(file)) {
            int offset = 0;
            while (offset < header.length) {
                int read = input.read(header, offset, header.length - offset);
                if (read < 0) {
                    return false;
                }
                offset += read;
            }
            return Arrays.equals(
                    header, new byte[] {'S','Q','L','i','t','e',' ','f','o','r','m','a','t',' ','3',0});
        }
    }

    private static void recoverInterruptedMigration(File databaseFile, byte[] key) throws Exception {
        File backup = new File(databaseFile.getPath() + BACKUP_SUFFIX);
        File temp = new File(databaseFile.getPath() + TEMP_SUFFIX);

        if (backup.exists()) {
            if (databaseFile.exists()) {
                if (!verifyEncryptedDatabase(databaseFile, key)) {
                    throw new IOException("Interrupted database migration requires manual recovery");
                }
                deleteLegacySidecars(databaseFile);
                deleteDatabaseFilesStrict(backup);
            } else if (temp.exists() && verifyEncryptedDatabase(temp, key)) {
                if (!temp.renameTo(databaseFile)) {
                    throw new IOException("Unable to finish encrypted database migration");
                }
                deleteLegacySidecars(databaseFile);
                deleteDatabaseFilesStrict(backup);
            } else {
                if (!backup.renameTo(databaseFile)) {
                    throw new IOException("Unable to restore database after interrupted migration");
                }
            }
        } else if (!databaseFile.exists() && temp.exists()) {
            if (verifyEncryptedDatabase(temp, key)) {
                if (!temp.renameTo(databaseFile)) {
                    throw new IOException("Unable to restore encrypted database from migration temporary file");
                }
            } else {
                deleteDatabaseFiles(temp);
            }
        }

        if (temp.exists() && databaseFile.exists()) {
            // A valid main database is authoritative; a leftover temporary file is not needed.
            if (isPlaintextSQLite(databaseFile) || verifyEncryptedDatabase(databaseFile, key)) {
                deleteDatabaseFiles(temp);
            }
        }
    }

    private static void migratePlaintextDatabase(File plaintextFile, byte[] key) throws Exception {
        File encryptedTemp = new File(plaintextFile.getPath() + TEMP_SUFFIX);
        File plaintextBackup = new File(plaintextFile.getPath() + BACKUP_SUFFIX);
        deleteDatabaseFiles(encryptedTemp);

        net.zetetic.database.sqlcipher.SQLiteDatabase source = null;
        try {
            source = net.zetetic.database.sqlcipher.SQLiteDatabase.openOrCreateDatabase(
                    plaintextFile, (net.zetetic.database.sqlcipher.SQLiteDatabase.CursorFactory) null);

            int userVersion = 0;
            try (Cursor integrityCursor = source.rawQuery("PRAGMA integrity_check", new Object[0])) {
                if (!integrityCursor.moveToFirst()
                        || !"ok".equalsIgnoreCase(integrityCursor.getString(0))) {
                    throw new IOException("Plaintext database failed integrity verification");
                }
            }

            try (Cursor versionCursor = source.rawQuery("PRAGMA user_version", new Object[0])) {
                if (versionCursor.moveToFirst()) {
                    userVersion = versionCursor.getInt(0);
                }
            }

            try (Cursor checkpoint = source.rawQuery("PRAGMA wal_checkpoint(FULL)", new Object[0])) {
                if (!checkpoint.moveToFirst() || checkpoint.getInt(0) != 0) {
                    throw new IOException("Unable to checkpoint the plaintext database WAL");
                }
            }

            source.execSQL("ATTACH DATABASE ? AS encrypted KEY ?",
                    new Object[] { encryptedTemp.getAbsolutePath(), key });

            try (Cursor export = source.rawQuery(
                    "SELECT sqlcipher_export('encrypted')", new Object[0])) {
                if (!export.moveToFirst()) {
                    throw new IOException("SQLCipher export did not return a result");
                }
            }

            executePragma(source, "PRAGMA encrypted.user_version = " + userVersion);
            source.execSQL("DETACH DATABASE encrypted");
            source.close();
            source = null;

            if (!verifyEncryptedDatabase(encryptedTemp, key)) {
                throw new IOException("Encrypted database failed integrity verification");
            }

            if (!plaintextFile.renameTo(plaintextBackup)) {
                throw new IOException("Unable to preserve original database during migration");
            }
            if (!encryptedTemp.renameTo(plaintextFile)) {
                plaintextBackup.renameTo(plaintextFile);
                throw new IOException("Unable to activate encrypted database");
            }

            deleteLegacySidecars(plaintextFile);
            deleteDatabaseFilesStrict(plaintextBackup);
            deleteSidecar(encryptedTemp, "-wal");
            deleteSidecar(encryptedTemp, "-shm");
        } catch (Exception e) {
            if (source != null) {
                try {
                    source.close();
                } catch (Exception ignored) {
                }
            }
            deleteDatabaseFiles(encryptedTemp);
            throw e;
        }
    }

    private static void executePragma(net.zetetic.database.sqlcipher.SQLiteDatabase db, String sql) {
        try (Cursor cursor = db.rawQuery(sql, new Object[0])) {
            while (cursor.moveToNext()) {
                // Drain PRAGMA result rows.
            }
        }
    }

    private static net.zetetic.database.sqlcipher.SQLiteDatabase openEncryptedDatabase(
            File file, byte[] key) {
        return net.zetetic.database.sqlcipher.SQLiteDatabase.openOrCreateDatabase(
                file, key, null, null);
    }

    private static boolean verifyEncryptedDatabase(File file, byte[] key) {
        if (!file.isFile() || file.length() == 0) {
            return false;
        }
        net.zetetic.database.sqlcipher.SQLiteDatabase db = null;
        try {
            db = openEncryptedDatabase(file, key);
            try (Cursor cipherCursor = db.rawQuery("PRAGMA cipher_version", new Object[0])) {
                if (!cipherCursor.moveToFirst()) {
                    return false;
                }
                String cipherVersion = cipherCursor.getString(0);
                if (cipherVersion == null || cipherVersion.length() == 0) {
                    return false;
                }
            }
            try (Cursor cursor = db.rawQuery("PRAGMA integrity_check", new Object[0])) {
                return cursor.moveToFirst() && "ok".equalsIgnoreCase(cursor.getString(0));
            }
        } catch (Exception e) {
            return false;
        } finally {
            if (db != null) {
                db.close();
            }
        }
    }

    private static void deleteDatabaseFiles(File file) throws IOException {
        deleteSidecar(file, "-wal");
        deleteSidecar(file, "-shm");
        deleteSidecar(file, "-journal");
        deleteIfExists(file);
    }

    private static void deleteLegacySidecars(File databaseFile) throws IOException {
        deleteSidecar(databaseFile, "-wal");
        deleteSidecar(databaseFile, "-shm");
        deleteSidecar(databaseFile, "-journal");
    }

    private static void deleteDatabaseFilesStrict(File file) throws IOException {
        deleteLegacySidecars(file);
        deleteIfExists(file);
    }

    private static void deleteSidecar(File file, String suffix) throws IOException {
        deleteIfExists(new File(file.getPath() + suffix));
    }

    private static void deleteIfExists(File file) throws IOException {
        if (file.exists() && !file.delete() && file.exists()) {
            throw new IOException("Unable to remove obsolete database file: " + file.getName());
        }
    }

    public SQLitePreparedStatement executeFast(String sql) throws SQLiteException {
        checkOpened();
        return new SQLitePreparedStatement(this, sql);
    }

    public Integer executeInt(String sql, Object... args) throws SQLiteException {
        checkOpened();
        SQLiteCursor cursor = queryFinalized(sql, args);
        try {
            if (!cursor.next()) {
                return null;
            }
            return cursor.intValue(0);
        } finally {
            cursor.dispose();
        }
    }

    public void explainQuery(String sql, Object... args) throws SQLiteException {
        checkOpened();
        SQLiteCursor cursor = new SQLitePreparedStatement(this, "EXPLAIN QUERY PLAN " + sql).query(args);
        try {
            while (cursor.next()) {
                // Intentionally do not log SQL or row contents.
            }
        } finally {
            cursor.dispose();
        }
    }

    public SQLiteCursor queryFinalized(String sql, Object... args) throws SQLiteException {
        checkOpened();
        return new SQLitePreparedStatement(this, sql).query(args);
    }

    Cursor rawQuery(String sql, Object[] args) throws SQLiteException {
        checkOpened();
        Object[] normalized = args == null ? new Object[0] : args.clone();
        for (int i = 0; i < normalized.length; i++) {
            if (normalized[i] instanceof Integer) {
                normalized[i] = ((Integer) normalized[i]).longValue();
            }
        }
        return database.rawQuery(sql, normalized);
    }

    SQLiteStatement compileStatement(String sql) throws SQLiteException {
        checkOpened();
        return database.compileStatement(sql);
    }

    public void attachDatabase(File file, String alias) throws SQLiteException {
        checkOpened();
        if (file == null || alias == null || !alias.matches("[A-Za-z_][A-Za-z0-9_]{0,30}")) {
            throw new IllegalArgumentException("Invalid attached database");
        }
        byte[] key = null;
        try {
            key = SecureKeyVault.readSecret(
                    ApplicationLoader.applicationContext, account, KEY_PURPOSE, KEY_FILE);
            if (key == null || key.length != 32) {
                throw new IOException("Account database key is unavailable");
            }
            database.execSQL("ATTACH DATABASE ? AS " + alias + " KEY ?",
                    new Object[] { file.getAbsolutePath(), key });
        } catch (Exception e) {
            throw new SQLiteException("Unable to attach encrypted database: " + e.getMessage());
        } finally {
            if (key != null) {
                Arrays.fill(key, (byte) 0);
            }
        }
    }

    public long getSQLiteHandle() {
        // Kept for source compatibility; SQLCipher owns the native handle.
        return 0;
    }

    public boolean wasCreated() {
        return created;
    }

    public void close() {
        if (isOpen) {
            try {
                commitTransaction();
                database.close();
            } catch (RuntimeException e) {
                // Do not log SQL arguments or database contents.
            } finally {
                isOpen = false;
            }
        }
    }

    void checkOpened() throws SQLiteException {
        if (!isOpen || !database.isOpen()) {
            throw new SQLiteException("Database closed");
        }
    }

    @Override
    protected void finalize() throws Throwable {
        try {
            close();
        } finally {
            super.finalize();
        }
    }

    public void beginTransaction() throws SQLiteException {
        checkOpened();
        if (inTransaction) {
            throw new SQLiteException("Database already in transaction");
        }
        try {
            database.beginTransaction();
            inTransaction = true;
        } catch (RuntimeException e) {
            throw new SQLiteException("Unable to begin database transaction: " + e.getMessage());
        }
    }

    public void commitTransaction() {
        if (!inTransaction) {
            return;
        }
        inTransaction = false;
        try {
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
    }
}
