import { describe, expect, it, vi } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { BasePeripheral } from './peripherals/peripheral.js';
import { RPROSC } from './peripherals/rosc.js';
import { RP2040 } from './rp2040.js';
import { opcodeBX, opcodeMOVS, opcodeNOP, opcodePOP, opcodePUSH } from './utils/assembler.js';

const r0 = 0;
const r4 = 4;
const lr = 14;

const VTOR = 0xe000ed08;
const NVIC_ISER = 0xe000e100;
const NVIC_ICER = 0xe000e180;
const NVIC_ISPR = 0xe000e200;
const NVIC_ICPR = 0xe000e280;
const SYST_CSR = 0xe000e010;
const SYST_RVR = 0xe000e014;
const SYST_CVR = 0xe000e018;
const PLL_SYS_CS = 0x40028000;
const PLL_SYS_PWR = 0x40028004;
const PLL_SYS_FBDIV_INT = 0x40028008;
const PLL_SYS_PRIM = 0x4002800c;
const PLL_SYS_CS_SET = 0x4002a000;
const PLL_SYS_PWR_CLEAR = 0x4002b004;
const ROSC_PHASE = 0x40060014;
const ROSC_STATUS = 0x40060018;
const ROSC_STATUS_SET = 0x40062018;
const ROSC_STATUS_CLEAR = 0x40063018;

const SYSTICK_ENABLE = 1 << 0;
const SYSTICK_TICKINT = 1 << 1;
const PLL_CS_LOCK = 0x80000000;
const PLL_PWR_RESET = 0x2d;
const PLL_PWR_PD = 0x00000001;
const PLL_PWR_VCOPD = 0x00000020;
const PLL_FBDIV_INT_RESET = 0;
const PLL_PRIM_RESET = 0x77000;
const ROSC_PHASE_RESET = 0x8;
const ROSC_STATUS_STABLE = 0x80000000;
const ROSC_STATUS_BADWRITE = 0x01000000;
const ROSC_STATUS_ENABLED = 0x00001000;

describe('RP2040', () => {
  it(`should initialize PC and SP according to bootrom's vector table`, () => {
    const rp2040 = new RP2040();
    rp2040.loadBootrom(new Uint32Array([0x20041f00, 0xee]));
    expect(rp2040.core.SP).toEqual(0x20041f00);
    expect(rp2040.core.PC).toEqual(0xee);
  });

  describe('IO Register Writes', () => {
    it('should replicate 8-bit values four times', () => {
      const rp2040 = new RP2040();
      const testPeripheral = new BasePeripheral(rp2040, 'TestPeripheral');
      const writeUint32 = vi.spyOn(testPeripheral, 'writeUint32');
      rp2040.peripherals[0x10] = testPeripheral;
      rp2040.writeUint8(0x10123, 0x534);
      expect(writeUint32).toHaveBeenCalledWith(0x120, 0x34343434);
    });

    it('should replicate 16-bit values twice', () => {
      const rp2040 = new RP2040();
      const testPeripheral = new BasePeripheral(rp2040, 'TestPeripheral');
      const writeUint32 = vi.spyOn(testPeripheral, 'writeUint32');
      rp2040.peripherals[0x10] = testPeripheral;
      rp2040.writeUint16(0x10123, 0x12345678);
      expect(writeUint32).toHaveBeenCalledWith(0x120, 0x56785678);
    });

    it('should support atomic I/O register write addresses', () => {
      const rp2040 = new RP2040();
      const testPeripheral = new BasePeripheral(rp2040, 'TestAtomic');
      vi.spyOn(testPeripheral, 'readUint32').mockReturnValue(0xff);
      const writeUint32 = vi.spyOn(testPeripheral, 'writeUint32');
      rp2040.peripherals[0x10] = testPeripheral;
      rp2040.writeUint32(0x11120, 0x0f);
      expect(writeUint32).toHaveBeenCalledWith(0x120, 0xf0);
    });
  });

  describe('SysTick registers', () => {
    it('does not free-run while disabled after construction', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      const cycleNanos = 1e9 / rp2040.clkSys;
      const initialValue = rp2040.readUint32(SYST_CVR);

      clock.tick(cycleNanos * 10);

      expect(rp2040.readUint32(SYST_CVR)).toBe(initialValue);
    });

    it('writing to SYST_CVR clears the visible counter without a zero-time interrupt', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      const cycleNanos = 1e9 / rp2040.clkSys;

      rp2040.writeUint32(SYST_RVR, 4);
      rp2040.writeUint32(SYST_CSR, SYSTICK_ENABLE | SYSTICK_TICKINT);
      rp2040.writeUint32(SYST_CVR, 0);

      expect(rp2040.readUint32(SYST_CVR)).toBe(0);
      clock.tick(0);
      expect(rp2040.core.pendingSystick).toBe(false);

      clock.tick(cycleNanos);
      expect(rp2040.readUint32(SYST_CVR)).toBe(4);

      clock.tick(cycleNanos * 3);
      expect(rp2040.core.pendingSystick).toBe(false);

      clock.tick(cycleNanos);
      expect(rp2040.core.pendingSystick).toBe(true);
    });

    it('halts without generating interrupts when SYST_RVR is 0', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      const cycleNanos = 1e9 / rp2040.clkSys;

      rp2040.writeUint32(SYST_RVR, 0);
      rp2040.writeUint32(SYST_CSR, SYSTICK_ENABLE | SYSTICK_TICKINT);
      rp2040.writeUint32(SYST_CVR, 0);

      clock.tick(cycleNanos * 100);
      expect(rp2040.core.pendingSystick).toBe(false);
      expect(rp2040.readUint32(SYST_CVR)).toBe(0);
    });

    it('resumes from an RVR=0 halt when SYST_RVR becomes nonzero', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      const cycleNanos = 1e9 / rp2040.clkSys;

      rp2040.writeUint32(SYST_RVR, 0);
      rp2040.writeUint32(SYST_CSR, SYSTICK_ENABLE | SYSTICK_TICKINT);
      rp2040.writeUint32(SYST_CVR, 0);

      clock.tick(cycleNanos);
      expect(rp2040.readUint32(SYST_CVR)).toBe(0);

      rp2040.writeUint32(SYST_RVR, 3);
      rp2040.writeUint32(SYST_CSR, SYSTICK_ENABLE | SYSTICK_TICKINT);

      clock.tick(cycleNanos);
      expect(rp2040.readUint32(SYST_CVR)).toBe(3);

      clock.tick(cycleNanos * 2);
      expect(rp2040.core.pendingSystick).toBe(false);

      clock.tick(cycleNanos);
      expect(rp2040.core.pendingSystick).toBe(true);
    });
  });

  describe('ROSC registers', () => {
    it('uses the hardware PHASE reset value', () => {
      const rp2040 = new RP2040();

      expect(rp2040.readUint32(ROSC_PHASE)).toBe(ROSC_PHASE_RESET);
    });

    it('preserves read-only STATUS bits and supports clearing BADWRITE', () => {
      const rp2040 = new RP2040();
      const rosc = rp2040.peripherals[0x40060] as RPROSC;

      expect((rp2040.readUint32(ROSC_STATUS) & ROSC_STATUS_STABLE) >>> 0).toBe(ROSC_STATUS_STABLE);
      rp2040.writeUint32(ROSC_STATUS, 0);
      expect((rp2040.readUint32(ROSC_STATUS) & ROSC_STATUS_STABLE) >>> 0).toBe(ROSC_STATUS_STABLE);

      rosc.status |= ROSC_STATUS_BADWRITE;
      expect(rp2040.readUint32(ROSC_STATUS) & ROSC_STATUS_BADWRITE).toBe(ROSC_STATUS_BADWRITE);

      rp2040.writeUint32(ROSC_STATUS_CLEAR, ROSC_STATUS_BADWRITE);
      const status = rp2040.readUint32(ROSC_STATUS);
      expect(status & ROSC_STATUS_BADWRITE).toBe(0);
      expect((status & ROSC_STATUS_STABLE) >>> 0).toBe(ROSC_STATUS_STABLE);
    });

    it('clears BADWRITE through a normal STATUS write', () => {
      const rp2040 = new RP2040();
      const rosc = rp2040.peripherals[0x40060] as RPROSC;

      rosc.status |= ROSC_STATUS_BADWRITE;
      rp2040.writeUint32(ROSC_STATUS, ROSC_STATUS_BADWRITE);

      expect(rp2040.readUint32(ROSC_STATUS) & ROSC_STATUS_BADWRITE).toBe(0);
    });

    it('does not clear BADWRITE on unrelated atomic STATUS writes', () => {
      const rp2040 = new RP2040();
      const rosc = rp2040.peripherals[0x40060] as RPROSC;

      rosc.status |= ROSC_STATUS_BADWRITE;
      rp2040.writeUint32(ROSC_STATUS_SET, ROSC_STATUS_ENABLED);

      expect(rp2040.readUint32(ROSC_STATUS) & ROSC_STATUS_BADWRITE).toBe(ROSC_STATUS_BADWRITE);
    });
  });

  describe('PLL registers', () => {
    it('uses hardware reset values and locks once powered', () => {
      const rp2040 = new RP2040();

      expect((rp2040.readUint32(PLL_SYS_CS) & PLL_CS_LOCK) >>> 0).toBe(0);
      expect(rp2040.readUint32(PLL_SYS_PWR)).toBe(PLL_PWR_RESET);
      expect(rp2040.readUint32(PLL_SYS_FBDIV_INT)).toBe(PLL_FBDIV_INT_RESET);
      expect(rp2040.readUint32(PLL_SYS_PRIM)).toBe(PLL_PRIM_RESET);

      rp2040.writeUint32(PLL_SYS_PWR_CLEAR, PLL_PWR_PD | PLL_PWR_VCOPD);
      expect((rp2040.readUint32(PLL_SYS_CS) & PLL_CS_LOCK) >>> 0).toBe(PLL_CS_LOCK);
    });

    it('does not store the synthetic LOCK bit in CS', () => {
      const rp2040 = new RP2040();

      rp2040.writeUint32(PLL_SYS_CS, PLL_CS_LOCK | 1);
      expect((rp2040.readUint32(PLL_SYS_CS) & PLL_CS_LOCK) >>> 0).toBe(0);

      rp2040.writeUint32(PLL_SYS_PWR_CLEAR, PLL_PWR_PD | PLL_PWR_VCOPD);
      expect((rp2040.readUint32(PLL_SYS_CS) & PLL_CS_LOCK) >>> 0).toBe(PLL_CS_LOCK);

      rp2040.writeUint32(PLL_SYS_CS_SET, 1);
      rp2040.writeUint32(PLL_SYS_PWR, PLL_PWR_RESET);

      expect((rp2040.readUint32(PLL_SYS_CS) & PLL_CS_LOCK) >>> 0).toBe(0);
    });

    it('masks reserved and read-only bits on writes', () => {
      const rp2040 = new RP2040();

      rp2040.writeUint32(PLL_SYS_CS, 0xffffffff);
      expect(rp2040.readUint32(PLL_SYS_CS)).toBe(0x13f);

      rp2040.writeUint32(PLL_SYS_PWR, 0xffffffff);
      expect(rp2040.readUint32(PLL_SYS_PWR)).toBe(0x2d);

      rp2040.writeUint32(PLL_SYS_FBDIV_INT, 0xffffffff);
      expect(rp2040.readUint32(PLL_SYS_FBDIV_INT)).toBe(0xfff);

      rp2040.writeUint32(PLL_SYS_PRIM, 0xffffffff);
      expect(rp2040.readUint32(PLL_SYS_PRIM)).toBe(0x77000);
    });
  });

  describe('exceptionEntry and exceptionReturn', () => {
    it('should execute an exception handler and return from it correctly', () => {
      const INT1 = 1 << 1;
      const INT1_HANDLER = 0x10000100;
      const EXC_INT1 = 16 + 1;
      const rp2040 = new RP2040();
      rp2040.core.SP = 0x20004000;
      rp2040.core.PC = 0x10004001;
      rp2040.core.registers[r0] = 0x44;
      rp2040.core.pendingInterrupts = INT1;
      rp2040.core.enabledInterrupts = INT1;
      rp2040.core.interruptsUpdated = true;
      rp2040.writeUint32(VTOR, 0x10000000);
      rp2040.writeUint32(0x10000000 + EXC_INT1 * 4, INT1_HANDLER);
      rp2040.writeUint16(INT1_HANDLER, opcodeMOVS(r0, 0x55));
      rp2040.writeUint16(INT1_HANDLER + 2, opcodeBX(lr));
      // Exception handler should start at this point.
      rp2040.step(); // MOVS r0, 0x55
      expect(rp2040.core.IPSR).toEqual(EXC_INT1);
      expect(rp2040.core.PC).toEqual(INT1_HANDLER + 2);
      expect(rp2040.core.registers[r0]).toEqual(0x55);
      rp2040.step(); // BX lr
      // Exception handler should return at this point.
      expect(rp2040.core.PC).toEqual(0x10004000);
      expect(rp2040.core.registers[r0]).toEqual(0x44);
      expect(rp2040.core.IPSR).toEqual(0);
    });

    it('should return correctly from exception with POP {lr}', () => {
      const INT1 = 1 << 1;
      const INT1_HANDLER = 0x10000100;
      const EXC_INT1 = 16 + 1;
      const rp2040 = new RP2040();
      rp2040.core.SP = 0x20004000;
      rp2040.core.PC = 0x10004001;
      rp2040.core.registers[r4] = 105;
      rp2040.core.pendingInterrupts = INT1;
      rp2040.core.enabledInterrupts = INT1;
      rp2040.core.interruptsUpdated = true;
      rp2040.writeUint32(VTOR, 0x10000000);
      rp2040.writeUint32(0x10000000 + EXC_INT1 * 4, INT1_HANDLER);
      rp2040.writeUint16(INT1_HANDLER, opcodePUSH(true, 0b01110000));
      rp2040.writeUint16(INT1_HANDLER + 2, opcodeMOVS(r4, 42));
      rp2040.writeUint16(INT1_HANDLER + 4, opcodePOP(true, 0b01110000));
      // Exception handler should start at this point.
      rp2040.step(); // push {r4, r5, r6, lr}
      expect(rp2040.core.IPSR).toEqual(EXC_INT1);
      expect(rp2040.core.PC).toEqual(INT1_HANDLER + 2);
      rp2040.step(); // mov r4, 42
      expect(rp2040.core.registers[r4]).toEqual(42);
      rp2040.step(); // pop {r4, r5, r6, pc}
      // Exception handler should return at this point.
      expect(rp2040.core.PC).toEqual(0x10004000);
      expect(rp2040.core.registers[r4]).toEqual(105);
      expect(rp2040.core.IPSR).toEqual(0);
    });

    it('should clear the pending interrupt flag in exceptionEntry() for user IRQs (> 25)', () => {
      const INT31 = 1 << 31;
      const INT31_HANDLER = 0x10003100;
      const EXC_INT31 = 16 + 31;
      const rp2040 = new RP2040();
      rp2040.core.SP = 0x20004000;
      rp2040.core.PC = 0x10004001;
      rp2040.writeUint32(NVIC_ISPR, INT31); // Set IRQ31 to pending
      rp2040.core.enabledInterrupts = INT31;
      rp2040.core.interruptsUpdated = true;
      rp2040.writeUint32(VTOR, 0x10000000);
      rp2040.writeUint32(0x10000000 + EXC_INT31 * 4, INT31_HANDLER);
      rp2040.writeUint16(INT31_HANDLER, opcodeNOP());
      expect(rp2040.core.pendingInterrupts).toEqual(INT31);
      // Exception handler should start at this point.
      rp2040.step(); // nop
      expect(rp2040.core.pendingInterrupts).toEqual(0); // interrupt flag has been cleared
      expect(rp2040.readUint32(NVIC_ISPR)).toEqual(0);
    });
  });

  describe('NVIC registers', () => {
    it('writing to NVIC_ISPR should set the corresponding pending interrupt bits', () => {
      const rp2040 = new RP2040();
      rp2040.core.pendingInterrupts = 0x1;
      rp2040.writeUint32(NVIC_ISPR, 0x10);
      expect(rp2040.core.pendingInterrupts).toBe(0x11);
    });

    it('writing to NVIC_ICPR should clear corresponding pending interrupt bits', () => {
      const rp2040 = new RP2040();
      rp2040.core.pendingInterrupts = 0xff00000f;
      rp2040.writeUint32(NVIC_ICPR, 0x1000000f);
      // Only the high 6 bits are actually cleared (see commit 5bc96994 for details)
      expect(rp2040.readUint32(NVIC_ISPR)).toBe(0xef00000f);
    });

    it('writing to NVIC_ISER should set the corresponding enabled interrupt bits', () => {
      const rp2040 = new RP2040();
      rp2040.core.enabledInterrupts = 0x1;
      rp2040.writeUint32(NVIC_ISER, 0x10);
      expect(rp2040.core.enabledInterrupts).toBe(0x11);
    });

    it('writing to NVIC_ICER should clear corresponding enabled interrupt bits', () => {
      const rp2040 = new RP2040();
      rp2040.core.enabledInterrupts = 0xff;
      rp2040.writeUint32(NVIC_ICER, 0x10);
      expect(rp2040.core.enabledInterrupts).toBe(0xef);
    });

    it('reading from NVIC_ISER/NVIC_ICER should return the current enabled interrupt bits', () => {
      const rp2040 = new RP2040();
      rp2040.core.enabledInterrupts = 0x1;
      expect(rp2040.readUint32(NVIC_ISER)).toEqual(0x1);
      expect(rp2040.readUint32(NVIC_ICER)).toEqual(0x1);
    });

    it('reading from NVIC_ISPR/NVIC_ICPR should return the current enabled interrupt bits', () => {
      const rp2040 = new RP2040();
      rp2040.core.pendingInterrupts = 0x2;
      expect(rp2040.readUint32(NVIC_ISPR)).toEqual(0x2);
      expect(rp2040.readUint32(NVIC_ICPR)).toEqual(0x2);
    });

    it('should update the interrupt levels correctly when writing to NVIC_IPR3', () => {
      const rp2040 = new RP2040();
      // Set the priority of interrupt number 14 to 2
      rp2040.writeUint32(0xe000e40c, 0x00800000);
      const { interruptPriorities } = rp2040.core;
      expect(interruptPriorities[0] | 0).toEqual(~(1 << 14));
      expect(interruptPriorities[1]).toEqual(0);
      expect(interruptPriorities[2]).toEqual(1 << 14);
      expect(interruptPriorities[3]).toEqual(0);
      expect(rp2040.readUint32(0xe000e40c)).toEqual(0x00800000);
    });

    it('should return the correct interrupt priorities when reading from NVIC_IPR5', () => {
      const rp2040 = new RP2040();
      rp2040.core.interruptPriorities[0] = 0;
      rp2040.core.interruptPriorities[1] = 0x001fffff; // interrupts 0 ... 20
      rp2040.core.interruptPriorities[2] = 0x00200000; // interrupt 21
      rp2040.core.interruptPriorities[3] = 0xffc00000; // interrupt 22 ... 31
      // Set the priority of interrupt number 14 to 2
      expect(rp2040.readUint32(0xe000e414)).toEqual(0xc0c08040 | 0);
    });
  });
});
