package io.eregion.deck;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import io.eregion.deck.DeckDtos.DeckCardInput;
import io.eregion.deck.DeckDtos.DraftRequest;
import jakarta.validation.Validation;
import jakarta.validation.Validator;

/** What a draft may hold: as much as a version, or no cards at all. */
class DraftRequestTest {

	private static final Validator VALIDATOR = Validation.buildDefaultValidatorFactory().getValidator();

	private static DeckCardInput line(int quantity, List<String> tags) {
		return new DeckCardInput(UUID.randomUUID(), quantity, "main", null, tags, null);
	}

	private static boolean accepted(Integer base, List<DeckCardInput> lines) {
		return VALIDATOR.validate(new DraftRequest(base, lines)).isEmpty();
	}

	@Test
	void aDraftMayHaveNoBaseVersionAndNoCards() {
		assertThat(accepted(null, List.of())).isTrue();
		assertThat(accepted(3, List.of(line(1, List.of("Ramp"))))).isTrue();
	}

	@Test
	void aDraftIsHeldToTheSizeOfAVersion() {
		assertThat(accepted(1, Collections.nCopies(1000, line(1, List.of())))).isTrue();
		assertThat(accepted(1, Collections.nCopies(1001, line(1, List.of())))).isFalse();
		assertThat(accepted(1, List.of(line(1, Collections.nCopies(13, "tag"))))).isFalse();
		assertThat(accepted(1, List.of(line(1, List.of("x".repeat(31)))))).isFalse();
	}

	@Test
	void missingOrImpossibleValuesAreRefused() {
		assertThat(accepted(1, null)).isFalse();
		assertThat(accepted(1, Arrays.asList((DeckCardInput) null))).isFalse();
		assertThat(accepted(0, List.of())).isFalse();
		assertThat(accepted(1, List.of(line(0, List.of())))).isFalse();
		assertThat(accepted(1, List.of(line(100, List.of())))).isFalse();
	}
}
