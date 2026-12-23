package io.eregion.xmage.manual;

import java.util.UUID;

/** Plain checks of the wire format (run by {@code ./build.sh test}); exits non-zero on the first failure. */
public final class ManualCommandCheck {

    private static int checks;

    public static void main(String[] args) throws Exception {
        UUID id = UUID.randomUUID();
        ManualCommand c = ManualCommand.parse("eregion-manual:1;id=m1;kind=move;object=" + id + ";to=libraryTop;tapped=true");
        check(c.id().equals("m1"), "id");
        check(c.kind().equals("move"), "kind");
        check(id.equals(c.uuid("object")), "uuid");
        check(c.get("to").equals("libraryTop"), "to");
        check(c.bool("tapped"), "bool");
        check(c.integer("count", 7) == 7, "integer fallback");

        ManualCommand t = ManualCommand.parse("eregion-manual:1;id=m2;kind=token;name=Soldier%3B+%3D+Hero;count=3");
        check(t.get("name").equals("Soldier; = Hero"), "decoded value: " + t.get("name"));
        check(t.integer("count", 1) == 3, "count");

        check(!ManualCommand.isCommand("eregion-manual-wake"), "the wake is not a command");
        check(!ManualCommand.isCommand(null), "null is not a command");
        refused("eregion-manual:1;kind=move");                       // no id
        refused("eregion-manual:1;id=x;object=1");                   // no kind
        refused("eregion-manual:1;id=x;kind=move;broken");           // no '='
        refused("eregion-manual:1;id=x;kind=move;n=" + "a".repeat(2100));

        String reply = ManualCommand.reply("m3", false, "That card is no longer there; sorry");
        check(reply.equals("eregion-manual-reply:1;id=m3;ok=false;message=That+card+is+no+longer+there%3B+sorry"), reply);
        check(ManualCommand.reply("m4", true, null).equals("eregion-manual-reply:1;id=m4;ok=true"), "ok reply");

        check(ManualCommand.parse("eregion-manual:1;id=a;kind=b").args().isEmpty(), "no args");
        check(ManualCommand.logMark("m5", true).equals("eregion-manual-log:1;begin=m5"), "log begin mark");
        check(ManualCommand.logMark("m5", false).equals("eregion-manual-log:1;end=m5"), "log end mark");
        System.out.println("ManualCommandCheck: " + checks + " checks passed");
    }

    private static void refused(String raw) {
        try {
            ManualCommand.parse(raw);
        } catch (IllegalArgumentException e) {
            checks++;
            return;
        }
        throw new AssertionError("should be refused: " + raw.substring(0, Math.min(60, raw.length())));
    }

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
        checks++;
    }
}
