import { BasePeripheral, Peripheral } from './peripheral.js';

const CTRL = 0x0;
const FREQA = 0x4;
const FREQB = 0x8;
const DORMANT = 0xc;
const DIV = 0x10;
const PHASE = 0x14;
const STATUS = 0x18;

const STATUS_STABLE = 0x80000000;
const STATUS_BADWRITE = 0x01000000;
const STATUS_DIV_RUNNING = 0x00010000;
const STATUS_ENABLED = 0x00001000;

export class RPROSC extends BasePeripheral implements Peripheral {
  ctrl = 0xaa0;
  freqa = 0;
  freqb = 0;
  dormant = 0;
  div = 0;
  phase = 0x8;
  status = STATUS_STABLE | STATUS_DIV_RUNNING | STATUS_ENABLED;

  readUint32(offset: number) {
    switch (offset) {
      case CTRL:
        return this.ctrl;
      case FREQA:
        return this.freqa;
      case FREQB:
        return this.freqb;
      case DORMANT:
        return this.dormant;
      case DIV:
        return this.div;
      case PHASE:
        return this.phase;
      case STATUS:
        return this.status;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case CTRL:
        this.ctrl = value;
        break;
      case FREQA:
        this.freqa = value;
        break;
      case FREQB:
        this.freqb = value;
        break;
      case DORMANT:
        this.dormant = value;
        break;
      case DIV:
        this.div = value;
        break;
      case PHASE:
        this.phase = value;
        break;
      case STATUS:
        if (value & STATUS_BADWRITE) {
          this.status &= ~STATUS_BADWRITE;
        }
        break;
      default:
        super.writeUint32(offset, value);
        break;
    }
  }

  writeUint32Atomic(offset: number, value: number, atomicType: number) {
    this.rawWriteValue = value;
    if (offset === STATUS) {
      this.writeUint32(offset, value);
      return;
    }
    super.writeUint32Atomic(offset, value, atomicType);
  }
}
