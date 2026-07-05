import { BasePeripheral, Peripheral } from './peripheral.js';

const CS = 0x0;
const PWR = 0x4;
const FBDIV_INT = 0x8;
const PRIM = 0xc;

const CS_LOCK = 0x80000000;
const CS_WRITABLE_BITS = 0x0000013f;
const PWR_PD = 0x00000001;
const PWR_VCOPD = 0x00000020;
const PWR_WRITABLE_BITS = 0x0000002d;
const FBDIV_INT_WRITABLE_BITS = 0x00000fff;
const PRIM_WRITABLE_BITS = 0x00077000;

export class RPPLL extends BasePeripheral implements Peripheral {
  cs = 1;
  pwr = 0x2d;
  fbdivInt = 0;
  prim = 0x77000;

  readUint32(offset: number) {
    switch (offset) {
      case CS:
        return this.cs | (this.locked ? CS_LOCK : 0);
      case PWR:
        return this.pwr;
      case FBDIV_INT:
        return this.fbdivInt;
      case PRIM:
        return this.prim;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case CS:
        this.cs = value & CS_WRITABLE_BITS;
        break;
      case PWR:
        this.pwr = value & PWR_WRITABLE_BITS;
        break;
      case FBDIV_INT:
        this.fbdivInt = value & FBDIV_INT_WRITABLE_BITS;
        break;
      case PRIM:
        this.prim = value & PRIM_WRITABLE_BITS;
        break;
      default:
        super.writeUint32(offset, value);
        break;
    }
  }

  private get locked() {
    return (this.pwr & (PWR_PD | PWR_VCOPD)) === 0;
  }
}
