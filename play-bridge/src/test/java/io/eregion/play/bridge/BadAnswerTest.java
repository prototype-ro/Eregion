package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;

/** B1.4: an answer the bridge could not use never leaves the seat without the question it was for. */
class BadAnswerTest {

    private static Prompts.Open open(String id) {
        JsonObject json = new JsonObject();
        json.addProperty("id", id);
        return new Prompts.Open(id, "number", json, null);
    }

    @Test
    void thePromptStillOpenIsTheOneGivenBack() {
        Prompts.Open before = open("0-1");
        assertSame(before, Prompts.openAfterFailure(before, before, true));
    }

    @Test
    void aPromptClosedByTheFailedAnswerIsOpenedAgain() {
        // The handler closed the prompt and then threw: the engine still waits for this answer, nothing asks again.
        Prompts.Open before = open("0-1");
        assertSame(before, Prompts.openAfterFailure(before, null, false));
    }

    @Test
    void aNewerQuestionIsNeverReplacedByTheOldOne() {
        Prompts.Open before = open("0-1");
        Prompts.Open newer = open("0-2");
        assertSame(newer, Prompts.openAfterFailure(before, newer, true));
        // The engine already asked something else that is being handled without a prompt: the old one stays closed.
        assertNull(Prompts.openAfterFailure(before, null, true));
    }

    @Test
    void nothingWasOpenAndNothingIsOpened() {
        assertNull(Prompts.openAfterFailure(null, null, false));
    }
}
