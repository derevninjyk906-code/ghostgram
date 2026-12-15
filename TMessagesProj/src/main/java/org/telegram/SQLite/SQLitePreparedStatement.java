/*
 * Ghostgram prepared statement compatibility wrapper backed by SQLCipher.
 */
package org.telegram.SQLite;

import org.telegram.tgnet.NativeByteBuffer;
import org.telegram.tgnet.TLObject;

import net.zetetic.database.sqlcipher.SQLiteStatement;

import java.nio.ByteBuffer;

public class SQLitePreparedStatement {

    private final SQLiteDatabase database;
    private final String query;
    private final SQLiteStatement statement;
    private boolean isFinalized;

    public SQLitePreparedStatement(SQLiteDatabase db, String sql) throws SQLiteException {
        database = db;
        query = sql;
        try {
            statement = db.compileStatement(sql);
        } catch (RuntimeException e) {
            throw new SQLiteException("Unable to prepare SQL statement: " + e.getMessage());
        }
    }

    public SQLiteCursor query(Object[] args) throws SQLiteException {
        checkFinalized();
        if (args == null) {
            throw new IllegalArgumentException("Query arguments must not be null");
        }
        try {
            return new SQLiteCursor(this, database.rawQuery(query, args));
        } catch (RuntimeException e) {
            throw new SQLiteException("Unable to execute SQL query: " + e.getMessage());
        }
    }

    public int step() throws SQLiteException {
        checkFinalized();
        try {
            if (query.trim().regionMatches(true, 0, "PRAGMA", 0, 6)) {
                try (android.database.Cursor cursor = database.rawQuery(query, new Object[0])) {
                    while (cursor.moveToNext()) {
                        // PRAGMA assignments can return a result row.
                    }
                }
            } else {
                statement.execute();
            }
            return 1;
        } catch (RuntimeException e) {
            throw new SQLiteException("Unable to execute SQL statement: " + e.getMessage());
        }
    }

    public SQLitePreparedStatement stepThis() throws SQLiteException {
        step();
        return this;
    }

    public void requery() throws SQLiteException {
        checkFinalized();
        statement.clearBindings();
    }

    public void dispose() {
        finalizeQuery();
    }

    void checkFinalized() throws SQLiteException {
        if (isFinalized) {
            throw new SQLiteException("Prepared query finalized");
        }
    }

    public void finalizeQuery() {
        if (isFinalized) {
            return;
        }
        isFinalized = true;
        try {
            statement.close();
        } catch (RuntimeException ignored) {
        }
    }

    public long getStatementHandle() {
        return 0;
    }

    public void bindInteger(int index, int value) throws SQLiteException {
        checkFinalized();
        statement.bindLong(index, value);
    }

    public void bindDouble(int index, double value) throws SQLiteException {
        checkFinalized();
        statement.bindDouble(index, value);
    }

    public void bindByteBuffer(int index, ByteBuffer value) throws SQLiteException {
        if (value == null) {
            bindNull(index);
            return;
        }
        ByteBuffer copy = value.duplicate();
        int length = copy.limit();
        copy.position(0);
        byte[] bytes = new byte[length];
        copy.get(bytes);
        statement.bindBlob(index, bytes);
    }

    public void bindByteBuffer(int index, NativeByteBuffer value) throws SQLiteException {
        if (value == null) {
            bindNull(index);
            return;
        }
        bindByteBuffer(index, value.buffer);
    }

    public void bindTlObject(int index, TLObject object) throws Exception {
        if (object == null) {
            bindNull(index);
            return;
        }
        NativeByteBuffer data = new NativeByteBuffer(object.getObjectSize());
        try {
            object.serializeToStream(data);
            data.buffer.position(0);
            byte[] bytes = new byte[data.buffer.limit()];
            data.buffer.get(bytes);
            statement.bindBlob(index, bytes);
        } finally {
            data.reuse();
        }
    }

    public void bindString(int index, String value) throws SQLiteException {
        checkFinalized();
        if (value == null) {
            statement.bindNull(index);
        } else {
            statement.bindString(index, value);
        }
    }

    public void bindLong(int index, long value) throws SQLiteException {
        checkFinalized();
        statement.bindLong(index, value);
    }

    public void bindNull(int index) throws SQLiteException {
        checkFinalized();
        statement.bindNull(index);
    }
}
