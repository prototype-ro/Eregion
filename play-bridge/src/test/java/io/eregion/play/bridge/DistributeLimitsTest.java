package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import mage.util.MultiAmountMessage;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class DistributeLimitsTest {

    @Test
    void twoBlockersGetRowLimitsAndTheTotalRange() {
        // A 5/5 blocked by two creatures: all 5 must be assigned, each blocker may get 0 to 5.
        JsonObject p = new JsonObject();
        Prompts.distributeLimits(p, List.of(new MultiAmountMessage("a", 0, 5, 3), new MultiAmountMessage("b", 0, 5, 2)), 5, 5);
        assertEquals(5, p.get("total").getAsInt());
        assertEquals(5, p.get("totalMin").getAsInt());
        assertEquals(0, p.get("min").getAsInt());
        assertEquals("[{\"min\":0,\"max\":5,\"start\":3},{\"min\":0,\"max\":5,\"start\":2}]", p.get("limits").toString());
    }

    @Test
    void aStartOutsideItsRowIsPulledInside() {
        JsonObject p = new JsonObject();
        Prompts.distributeLimits(p, List.of(new MultiAmountMessage("a", 1, 3, 9)), 0, 3);
        assertEquals("[{\"min\":1,\"max\":3,\"start\":3}]", p.get("limits").toString());
        assertEquals(0, p.get("totalMin").getAsInt());
        assertEquals(1, p.get("min").getAsInt());
    }
}
