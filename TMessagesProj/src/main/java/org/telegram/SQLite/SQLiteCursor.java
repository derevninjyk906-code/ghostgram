/*
 * Ghostgram cursor compatibility wrapper backed by SQLCipher cursors.
 */
package org.telegram.SQLite;

import android.database.Cursor;

import org.telegram.tgnet.NativeByteBuffer;
import org.telegram.tgnet.TLObject;
import org.telegram.tgnet.Vector;

public class SQLiteCursor {

    public static final int FIELD_TYPE_INT = 1;
    public static final int FIELD_TYPE_FLOAT = 2;
    public static final int FIELD_TYPE_STRING = 3;
    public static final int FIELD_TYPE_BYTEARRAY = 4;
    public static final int FIELD_TYPE_NULL = 5;

    private final SQLitePreparedStatement preparedStatement;
    private final Cursor cursor;
    private boolean inRow;

    public SQLiteCursor(SQLitePreparedStatement stmt, Cursor result) {
        preparedStatement = stmt;
        cursor = result;
    }

    public boolean isNull(int columnIndex) throws SQLiteException {
        checkRow();
        return cursor.isNull(columnIndex);
    }

    public SQLitePreparedStatement getPreparedStatement() {
        return preparedStatement;
    }

    public int intValue(int columnIndex) throws SQLiteException {
        checkRow();
        return cursor.getInt(columnIndex);
    }

    public double doubleValue(int columnIndex) throws SQLiteException {
        checkRow();
        return cursor.getDouble(columnIndex);
    }

    public long longValue(int columnIndex) throws SQLiteException {
        checkRow();
        return cursor.getLong(columnIndex);
    }

    public String stringValue(int columnIndex) throws SQLiteException {
        checkRow();
        return cursor.getString(columnIndex);
    }

    public byte[] byteArrayValue(int columnIndex) throws SQLiteException {
        checkRow();
        return cursor.getBlob(columnIndex);
    }

    public NativeByteBuffer byteBufferValue(int columnIndex) throws SQLiteException {
        checkRow();
        byte[] bytes = cursor.getBlob(columnIndex);
        if (bytes == null || bytes.length == 0) {
            return null;
        }
        try {
            NativeByteBuffer result = new NativeByteBuffer(bytes.length);
            result.buffer.put(bytes);
            result.buffer.position(0);
            return result;
        } catch (Exception e) {
            throw new SQLiteException("Unable to allocate database byte buffer: " + e.getMessage());
        }
    }

    public <T extends TLObject> T tlObjectValue(int columnIndex,
            Vector.TLDeserializer<T> deserializer, boolean exception) throws SQLiteException {
        NativeByteBuffer data = byteBufferValue(columnIndex);
        if (data == null) {
            return null;
        }
        try {
            int constructor = data.readInt32(exception);
            return deserializer.deserialize(data, constructor, exception);
        } finally {
            data.reuse();
        }
    }

    public int getTypeOf(int columnIndex) throws SQLiteException {
        checkRow();
        switch (cursor.getType(columnIndex)) {
            case Cursor.FIELD_TYPE_INTEGER:
                return FIELD_TYPE_INT;
            case Cursor.FIELD_TYPE_FLOAT:
                return FIELD_TYPE_FLOAT;
            case Cursor.FIELD_TYPE_STRING:
                return FIELD_TYPE_STRING;
            case Cursor.FIELD_TYPE_BLOB:
                return FIELD_TYPE_BYTEARRAY;
            case Cursor.FIELD_TYPE_NULL:
            default:
                return FIELD_TYPE_NULL;
        }
    }

    public boolean next() throws SQLiteException {
        try {
            inRow = cursor.moveToNext();
            return inRow;
        } catch (RuntimeException e) {
            throw new SQLiteException("Unable to advance database cursor: " + e.getMessage());
        }
    }

    public long getStatementHandle() {
        return 0;
    }

    public int getColumnCount() {
        return cursor.getColumnCount();
    }

    public void dispose() {
        try {
            cursor.close();
        } finally {
            preparedStatement.dispose();
        }
    }

    void checkRow() throws SQLiteException {
        if (!inRow) {
            throw new SQLiteException("You must call next before reading a row");
        }
    }
}
