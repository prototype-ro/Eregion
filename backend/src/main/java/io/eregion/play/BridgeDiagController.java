package io.eregion.play;

import java.util.Map;
import java.util.UUID;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.custom.ArtStorage;

/**
 * Operator checks, behind the bridge secret like every /api/play/bridge path (io.eregion.config.BridgeOnlyFilter):
 * without it these answer 404. They say why something fails; they never return content or secrets.
 */
@RestController
@RequestMapping("/api/play/bridge/diag")
public class BridgeDiagController {

	private final ArtStorage art;

	public BridgeDiagController(ArtStorage art) {
		this.art = art;
	}

	/** Where an uploaded image is kept and whether the bucket gives it back. */
	@GetMapping("/art/{id}")
	public Map<String, Object> art(@PathVariable UUID id) {
		return art.diagnose(id);
	}
}
