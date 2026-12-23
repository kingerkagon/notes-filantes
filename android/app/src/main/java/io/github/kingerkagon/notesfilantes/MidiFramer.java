package io.github.kingerkagon.notesfilantes;

/**
 * Découpe le flux d'octets d'un piano en messages complets, statut toujours présent.
 * Gère les messages coupés entre deux paquets et le « running status » ; ignore les SysEx
 * et les messages système (horloge, « active sensing » envoyé en continu par les pianos Yamaha).
 */
class MidiFramer {

    private int status = 0; // 0 : octets ignorés jusqu'au prochain statut
    private int first = -1; // premier octet de données d'un message à deux octets

    int[] parse(byte[] bytes, int offset, int count) {
        int[] out = new int[count * 3 + 3];
        int n = 0;
        for (int i = offset; i < offset + count; i++) {
            int b = bytes[i] & 0xff;
            if (b >= 0xf8) continue; // temps réel : peut tomber au milieu d'un message
            if (b >= 0x80) {
                status = b < 0xf0 ? b : 0;
                first = -1;
                continue;
            }
            if (status == 0) continue;
            int type = status & 0xf0;
            if (type == 0xc0 || type == 0xd0) {
                out[n++] = status;
                out[n++] = b;
            } else if (first < 0) {
                first = b;
            } else {
                out[n++] = status;
                out[n++] = first;
                out[n++] = b;
                first = -1;
            }
        }
        return java.util.Arrays.copyOf(out, n);
    }
}
