'use strict';
// LWJGL 2 key codes (what Minecraft 1.8.9 uses) and their names, for keybind settings.

const NAMES = {
  0: 'None', 1: 'Esc', 14: 'Backspace', 15: 'Tab', 28: 'Enter', 29: 'Left Ctrl', 42: 'Left Shift', 54: 'Right Shift',
  56: 'Left Alt', 57: 'Space', 58: 'Caps Lock', 157: 'Right Ctrl', 184: 'Right Alt', 41: '`', 12: '-', 13: '=',
  26: '[', 27: ']', 39: ';', 40: "'", 43: '\\', 51: ',', 52: '.', 53: '/', 55: 'Num *', 74: 'Num -', 78: 'Num +',
  83: 'Num .', 156: 'Num Enter', 181: 'Num /', 197: 'Pause', 199: 'Home', 200: 'Up', 201: 'Page Up', 203: 'Left',
  205: 'Right', 207: 'End', 208: 'Down', 209: 'Page Down', 210: 'Insert', 211: 'Delete', 219: 'Left Win', 220: 'Right Win',
  69: 'Num Lock', 70: 'Scroll Lock', 183: 'Print Screen',
};
'1234567890'.split('').forEach((c, i) => { NAMES[2 + i] = c; });
['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'].forEach((row, r) => row.split('').forEach((c, i) => { NAMES[[16, 30, 44][r] + i] = c; }));
[59, 60, 61, 62, 63, 64, 65, 66, 67, 68].forEach((code, i) => { NAMES[code] = `F${i + 1}`; });
NAMES[87] = 'F11'; NAMES[88] = 'F12';
[[71, 7], [72, 8], [73, 9], [75, 4], [76, 5], [77, 6], [79, 1], [80, 2], [81, 3], [82, 0]].forEach(([code, n]) => { NAMES[code] = `Num ${n}`; });

const keyName = (code) => NAMES[Number(code) || 0] || `Key ${code}`;

module.exports = { keyName, NAMES };
