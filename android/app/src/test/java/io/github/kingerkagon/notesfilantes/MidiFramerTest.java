package io.github.kingerkagon.notesfilantes;

import static org.junit.Assert.assertArrayEquals;

import org.junit.Test;

public class MidiFramerTest {

    private static int[] parse(MidiFramer f, int... bytes) {
        byte[] b = new byte[bytes.length];
        for (int i = 0; i < b.length; i++) b[i] = (byte) bytes[i];
        return f.parse(b, 0, b.length);
    }

    @Test
    public void severalMessagesAndRunningStatus() {
        assertArrayEquals(
            new int[] { 0x90, 60, 80, 0x90, 64, 81, 0xc0, 5, 0xb0, 64, 127 },
            parse(new MidiFramer(), 0x90, 60, 80, 64, 81, 0xc0, 5, 0xb0, 64, 127)
        );
    }

    @Test
    public void messageSplitBetweenPackets() {
        MidiFramer f = new MidiFramer();
        assertArrayEquals(new int[] {}, parse(f, 0x90, 60));
        assertArrayEquals(new int[] { 0x90, 60, 80 }, parse(f, 80));
    }

    @Test
    public void realTimeAndSysexIgnored() {
        assertArrayEquals(
            new int[] { 0x90, 60, 80, 0x80, 60, 0 },
            parse(new MidiFramer(), 0xfe, 0x90, 0xf8, 60, 0xfe, 80, 0xf0, 0x43, 1, 2, 0xf7, 0x80, 60, 0)
        );
    }

    @Test
    public void longRunOfProgramChanges() {
        assertArrayEquals(new int[] { 0xc0, 1, 0xc0, 2, 0xc0, 3 }, parse(new MidiFramer(), 0xc0, 1, 2, 3));
    }
}
