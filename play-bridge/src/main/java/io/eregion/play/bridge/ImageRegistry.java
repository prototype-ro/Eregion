package io.eregion.play.bridge;

import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Which deck entry (printing or custom art) each card object shows.
 *
 * XMage makes the card objects on the server and does not tell the client which deck line a
 * card came from, so the link is: owner seat, card name, then the XMage printing the entry was
 * submitted with, then a copy index. Each deck entry copy is given to one card object, the
 * first time that object is seen by anyone, and stays with it for the whole game and in every
 * player's view. Objects beyond the deck's copies (copies of spells) show the first entry.
 *
 * Not thread safe; the room's single thread owns it.
 */
public final class ImageRegistry {

    /** One physical copy of a deck line. */
    public record Entry(String name, String xmageSet, String xmageNumber, String exportSet, String exportNumber,
                        String normal, String artCrop, String back, boolean custom, int copy) {
    }

    private static final class Slot {
        final Entry entry;
        String takenBy;

        Slot(Entry entry) {
            this.entry = entry;
        }
    }

    /** seat -> name key (full name and each face) -> copies. */
    private final Map<String, Map<String, List<Slot>>> bySeat = new HashMap<>();
    private final Map<String, Slot> byObject = new HashMap<>();

    public void addDeck(String seatId, List<Entry> entries) {
        Map<String, List<Slot>> names = bySeat.computeIfAbsent(seatId, s -> new HashMap<>());
        for (Entry e : entries) {
            Slot slot = new Slot(e);
            names.computeIfAbsent(Texts.nameKey(e.name()), k -> new ArrayList<>()).add(slot);
            if (e.name().contains(" // ")) {
                for (String face : e.name().split(" // ")) {
                    names.computeIfAbsent(Texts.nameKey(face), k -> new ArrayList<>()).add(slot);
                }
            }
        }
    }

    public boolean seatHasName(String seatId, String name) {
        Map<String, List<Slot>> names = bySeat.get(seatId);
        return names != null && names.containsKey(Texts.nameKey(name));
    }

    /**
     * The image of the deck entry behind a card object. {@code objectKey} is the XMage card id
     * (the same in every zone); the first call for a key fixes its entry.
     */
    public JsonObject imageFor(String seatId, String objectKey, String name, String xmageSet, String xmageNumber) {
        Slot slot = byObject.get(seatId + "/" + objectKey);
        if (slot == null) {
            slot = pick(seatId, name, xmageSet, xmageNumber, true);
            if (slot == null) {
                return null;
            }
            if (slot.takenBy == null) {
                slot.takenBy = objectKey;
            }
            byObject.put(seatId + "/" + objectKey, slot);
        }
        return json(slot.entry, name);
    }

    /** The image a name would show, without tying a deck copy to an object (copies of spells, unknown owners). */
    public JsonObject peek(String seatId, String name, String xmageSet, String xmageNumber) {
        Slot slot = pick(seatId, name, xmageSet, xmageNumber, false);
        return slot == null ? null : json(slot.entry, name);
    }

    private Slot pick(String seatId, String name, String xmageSet, String xmageNumber, boolean freeFirst) {
        Map<String, List<Slot>> names = bySeat.get(seatId);
        List<Slot> slots = names == null ? null : names.get(Texts.nameKey(name));
        if (slots == null || slots.isEmpty()) {
            return null;
        }
        if (freeFirst) {
            for (Slot s : slots) {
                if (s.takenBy == null && samePrinting(s.entry, xmageSet, xmageNumber)) {
                    return s;
                }
            }
            for (Slot s : slots) {
                if (s.takenBy == null) {
                    return s;
                }
            }
        }
        for (Slot s : slots) {
            if (samePrinting(s.entry, xmageSet, xmageNumber)) {
                return s;
            }
        }
        return slots.get(0);
    }

    private static boolean samePrinting(Entry e, String set, String number) {
        return set != null && number != null && set.equalsIgnoreCase(e.xmageSet()) && number.equalsIgnoreCase(e.xmageNumber());
    }

    /** CardImage of docs/play/protocol.md. The back face is shown as the front when the object is the back face. */
    private static JsonObject json(Entry e, String objectName) {
        boolean isBackFace = e.back() != null && e.name().contains(" // ")
                && Texts.nameKey(e.name().substring(e.name().indexOf(" // ") + 4)).equals(Texts.nameKey(objectName));
        String normal = isBackFace ? e.back() : e.normal();
        if (normal == null) {
            return null;        // a deck line with no picture: no CardImage (its normal is a string), the table draws a frame
        }
        JsonObject o = new JsonObject();
        o.addProperty("setCode", e.custom() ? "custom" : e.exportSet());
        o.addProperty("collectorNumber", e.exportNumber());
        o.addProperty("normal", normal);
        if (e.artCrop() == null) {
            o.add("artCrop", JsonNull.INSTANCE);
        } else {
            o.addProperty("artCrop", e.artCrop());
        }
        String other = isBackFace ? e.normal() : e.back();
        if (other == null) {
            o.add("back", JsonNull.INSTANCE);
        } else {
            o.addProperty("back", other);
            // Which face `normal` shows: a two-faced card says so, so the table can name the face that is up.
            o.addProperty("face", isBackFace ? "back" : "front");
        }
        return o;
    }
}
