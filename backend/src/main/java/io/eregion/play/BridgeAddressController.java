package io.eregion.play;

import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.play.PlayDtos.AnnounceRequest;
import io.eregion.play.PlayDtos.BridgeAddress;
import jakarta.validation.Valid;

/**
 * For the play bridge only (its shared secret, see io.eregion.config.BridgeOnlyFilter; without it this path answers
 * 404): the bridge says where browsers reach it, on start and every few minutes as a heartbeat.
 */
@RestController
@RequestMapping("/api/play/bridge/address")
public class BridgeAddressController {

	private final BridgeAddresses addresses;

	public BridgeAddressController(BridgeAddresses addresses) {
		this.addresses = addresses;
	}

	/** 400 for anything but an https trycloudflare.com quick tunnel or a host in EREGION_PLAY_BRIDGE_HOSTS. */
	@PutMapping
	public BridgeAddress announce(@Valid @RequestBody AnnounceRequest request) {
		return addresses.announce(request.url());
	}
}
