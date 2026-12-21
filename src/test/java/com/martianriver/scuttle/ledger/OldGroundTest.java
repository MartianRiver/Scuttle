package com.martianriver.scuttle.ledger;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class OldGroundTest {

    @Test
    void inhabitedTimeAtTheThresholdIsOld() {
        assertTrue(OldGround.classify(null, 3600, 3600));
        assertTrue(OldGround.classify(null, 99999, 3600));
        assertFalse(OldGround.classify(null, 3599, 3600));
        assertFalse(OldGround.classify(null, 0, 3600));
    }

    @Test
    void aStoredFlagNeverChanges() {
        assertFalse(OldGround.classify(false, 1_000_000, 3600));
        assertTrue(OldGround.classify(true, 0, 3600));
    }

    @Test
    void freshUntouchedChunksGetNoKey() {
        assertFalse(OldGround.needsFlagWrite(false, false, false, 0));
        assertTrue(OldGround.needsFlagWrite(false, false, false, 1));
        assertTrue(OldGround.needsFlagWrite(false, true, false, 0));
        assertTrue(OldGround.needsFlagWrite(false, false, true, 5000));
        assertFalse(OldGround.needsFlagWrite(true, true, true, 5000));
    }
}
