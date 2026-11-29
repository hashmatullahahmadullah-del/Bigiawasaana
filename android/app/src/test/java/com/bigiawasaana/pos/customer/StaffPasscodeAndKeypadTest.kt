package com.bigiawasaana.pos.customer

import com.bigiawasaana.pos.customer.kiosk.KioskOperatingMode
import com.bigiawasaana.pos.customer.model.CustomTipValidator
import com.bigiawasaana.pos.customer.security.InMemoryPasscodeStore
import com.bigiawasaana.pos.customer.security.PasscodeCheckResult
import com.bigiawasaana.pos.customer.security.StaffPasscodeManager
import org.junit.Assert.*
import org.junit.Test

class StaffPasscodeAndKeypadTest {

    @Test
    fun testInitialPinSetupHashesAndNeverStoresPlaintext() {
        val store = InMemoryPasscodeStore()
        var clock = 1_000_000L
        val mgr = StaffPasscodeManager(store) { clock }

        assertFalse(mgr.hasConfiguredPasscode())
        assertEquals(PasscodeCheckResult.NotConfigured, mgr.verifyPasscode("4829"))

        assertTrue(mgr.configureInitialPasscode("12", "12").isFailure)
        assertTrue(mgr.configureInitialPasscode("4829", "4828").isFailure)
        assertTrue(mgr.configureInitialPasscode("4829", "4829").isSuccess)
        assertTrue(mgr.hasConfiguredPasscode())

        // Verify stored hash/salt and logs never contain raw PIN
        assertFalse(store.getString("staff_pin_pbkdf2_hash").orEmpty().contains("4829"))
        assertFalse(store.getString("staff_pin_salt_b64").orEmpty().contains("4829"))
        assertTrue(mgr.getSecurityLogs().none { it.contains("4829") })
    }

    @Test
    fun testRateLimitingLocksOutAfterFiveWrongAttemptsAndResetsAfterExpiry() {
        val store = InMemoryPasscodeStore()
        var clock = 2_000_000L
        val mgr = StaffPasscodeManager(store) { clock }
        assertTrue(mgr.configureInitialPasscode("7391", "7391").isSuccess)

        for (attempt in 1..4) {
            val res = mgr.verifyPasscode("000$attempt", "EXIT_CUSTOMER_MODE")
            assertTrue(res is PasscodeCheckResult.Rejected)
            assertEquals(5 - attempt, (res as PasscodeCheckResult.Rejected).remainingAttempts)
        }

        // 5th wrong attempt triggers 5-minute lockout
        val fifth = mgr.verifyPasscode("9999", "EXIT_CUSTOMER_MODE")
        assertTrue(fifth is PasscodeCheckResult.RateLimited)
        assertEquals(300L, (fifth as PasscodeCheckResult.RateLimited).remainingSeconds)

        // Even correct PIN is rejected while rate-limited
        assertTrue(mgr.verifyPasscode("7391", "EXIT_CUSTOMER_MODE") is PasscodeCheckResult.RateLimited)

        // Advance clock 5 minutes -> succeeds
        clock += 300_001L
        assertEquals(PasscodeCheckResult.Verified, mgr.verifyPasscode("7391", "EXIT_CUSTOMER_MODE"))
    }

    @Test
    fun testChangePinAndOwnerRecoveryWithoutBypassCode() {
        val store = InMemoryPasscodeStore()
        var clock = 3_000_000L
        val mgr = StaffPasscodeManager(store) { clock }
        mgr.configureInitialPasscode("2468", "2468")
        mgr.setPreferredKioskMode(KioskOperatingMode.MODE_B_MANAGED_KIOSK)
        assertEquals(KioskOperatingMode.MODE_B_MANAGED_KIOSK, mgr.getPreferredKioskMode())

        // Wrong current PIN cannot change PIN
        assertTrue(mgr.changePasscode("0000", "1357", "1357").isFailure)

        // Valid change disables old PIN and enables new PIN
        assertTrue(mgr.changePasscode("2468", "1357", "1357").isSuccess)
        assertTrue(mgr.verifyPasscode("2468") is PasscodeCheckResult.Rejected)
        assertEquals(PasscodeCheckResult.Verified, mgr.verifyPasscode("1357"))

        // Lock out via 5 bad tries, then exercise Authorized Owner Recovery
        repeat(5) { mgr.verifyPasscode("0000") }
        assertTrue(mgr.getLockoutRemainingSeconds() > 0L)
        assertTrue(mgr.resetPasscodeViaAuthorizedRecovery("9052", "9052").isSuccess)
        assertEquals(0L, mgr.getLockoutRemainingSeconds())
        assertEquals(PasscodeCheckResult.Verified, mgr.verifyPasscode("9052"))
    }

    @Test
    fun testCustomTipValidatorHandlesDigitsDecimalsClearAndMaxCap() {
        val p1 = CustomTipValidator.sanitizeInput("3.50")
        assertEquals("3.50", p1.sanitizedText)
        assertEquals(350L, p1.tipCents)
        assertNull(p1.warningMessage)

        val p2 = CustomTipValidator.sanitizeInput(".75")
        assertEquals("0.75", p2.sanitizedText)
        assertEquals(75L, p2.tipCents)

        val p3 = CustomTipValidator.sanitizeInput("12.349")
        assertEquals("12.34", p3.sanitizedText)
        assertEquals(1234L, p3.tipCents)

        val pCap = CustomTipValidator.sanitizeInput("150.00")
        assertEquals("100.00", pCap.sanitizedText)
        assertEquals(10000L, pCap.tipCents)
        assertNotNull(pCap.warningMessage)

        val pClear = CustomTipValidator.sanitizeInput("")
        assertEquals("", pClear.sanitizedText)
        assertEquals(0L, pClear.tipCents)

        val pNeg = CustomTipValidator.sanitizeInput("-15.00")
        assertEquals("", pNeg.sanitizedText)
        assertEquals(0L, pNeg.tipCents)
        assertNotNull(pNeg.warningMessage)
    }
}
