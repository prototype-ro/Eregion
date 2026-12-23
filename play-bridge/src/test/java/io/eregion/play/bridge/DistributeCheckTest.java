package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import mage.util.MultiAmountMessage;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * B1.3: a split is checked against the limits the prompt carried. XMage itself takes a split that breaks them and
 * quietly uses its own default instead (MultiAmountType.parseAnswer), so the damage would go where nobody chose.
 */
class DistributeCheckTest {

    private static final List<String> KEYS = List.of("o1", "o2");

    /** A 5/5 blocked by two creatures: all 5 assigned, each blocker 0 to 5. */
    private static JsonObject fiveAmongTwo() {
        JsonObject p = new JsonObject();
        Prompts.distributeLimits(p, List.of(new MultiAmountMessage("a", 0, 5, 3), new MultiAmountMessage("b", 0, 5, 2)), 5, 5);
        return p;
    }

    private static JsonObject amounts(String json) {
        return JsonParser.parseString(json).getAsJsonObject();
    }

    @Test
    void aSplitInsideTheLimitsPasses() {
        assertNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":3,\"o2\":2}")));
        assertNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":5}")));       // a row left out is 0
    }

    @Test
    void aTotalThatIsTooHighOrTooLowIsRefused() {
        String high = Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":4,\"o2\":4}"));
        assertNotNull(high);
        assertTrue(high.contains("5"), high);
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":1,\"o2\":1}")));
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{}")));
    }

    @Test
    void aTotalMayLieAnywhereInItsRange() {
        // "Up to 3 counters": the sum may be 0 to 3.
        JsonObject p = new JsonObject();
        Prompts.distributeLimits(p, List.of(new MultiAmountMessage("a", 0, 3, 0), new MultiAmountMessage("b", 0, 3, 0)), 0, 3);
        assertNull(Prompts.distributeProblem(p, KEYS, amounts("{}")));
        assertNull(Prompts.distributeProblem(p, KEYS, amounts("{\"o1\":1,\"o2\":2}")));
        assertNotNull(Prompts.distributeProblem(p, KEYS, amounts("{\"o1\":2,\"o2\":2}")));
    }

    @Test
    void aRowOutsideItsOwnLimitsIsRefused() {
        // Each row at least 1 and at most 3, 4 in all.
        JsonObject p = new JsonObject();
        Prompts.distributeLimits(p, List.of(new MultiAmountMessage("a", 1, 3, 1), new MultiAmountMessage("b", 1, 3, 1)), 4, 4);
        assertNull(Prompts.distributeProblem(p, KEYS, amounts("{\"o1\":1,\"o2\":3}")));
        assertNotNull(Prompts.distributeProblem(p, KEYS, amounts("{\"o1\":4,\"o2\":0}")));
        assertNotNull(Prompts.distributeProblem(p, KEYS, amounts("{\"o1\":4}")));
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":-1,\"o2\":6}")));
    }

    @Test
    void whatIsNotAWholeNumberOrNotARowIsRefusedWithoutThrowing() {
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":\"many\",\"o2\":2}")));
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":2.5,\"o2\":2.5}")));
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":[5],\"o2\":0}")));
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":3,\"o2\":2,\"o9\":0}")));
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, amounts("{\"o1\":99999999999,\"o2\":0}")));
        assertNotNull(Prompts.distributeProblem(fiveAmongTwo(), KEYS, null));
    }

    @Test
    void aPromptWithoutLimitsStillChecksItsTotal() {
        // Defensive: a prompt built without the row limits keeps the total check.
        JsonObject p = new JsonObject();
        p.addProperty("total", 3);
        assertNull(Prompts.distributeProblem(p, KEYS, amounts("{\"o1\":1,\"o2\":2}")));
        assertNotNull(Prompts.distributeProblem(p, KEYS, amounts("{\"o1\":3,\"o2\":2}")));
    }
}
