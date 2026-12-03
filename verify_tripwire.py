import hashlib
import sys

P = 2**256 - 2**32 - 977
TAG = "OPEQ quantum tripwire v1"
CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def ripemd160(data):
    try:
        return hashlib.new("ripemd160", data).digest()
    except ValueError:
        sys.exit("this Python has no RIPEMD-160; run it with a Python built against OpenSSL that still ships it, or compare only the public keys")


def polymod(values):
    gen = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if (top >> i) & 1 else 0
    return chk


def p2wpkh(hrp, program):
    acc, bits, data = 0, 0, [0]
    for b in program:
        acc = (acc << 8) | b
        bits += 8
        while bits >= 5:
            bits -= 5
            data.append((acc >> bits) & 31)
    if bits:
        data.append((acc << (5 - bits)) & 31)
    expanded = [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]
    mod = polymod(expanded + data + [0] * 6) ^ 1
    return hrp + "1" + "".join(CHARSET[d] for d in data + [(mod >> 5 * (5 - i)) & 31 for i in range(6)])


def nums(index):
    for ctr in range(1000):
        h = hashlib.sha256(f"{TAG}/{index}/{ctr}".encode()).digest()
        x = int.from_bytes(h, "big")
        if x >= P:
            continue
        rhs = (pow(x, 3, P) + 7) % P
        y = pow(rhs, (P + 1) // 4, P)
        if y * y % P == rhs:
            return ctr, b"\x02" + h
    raise SystemExit("no point found")


print(f"Each key is the first point on secp256k1 whose x is SHA-256(\"{TAG}/<index>/<counter>\").")
print("Nobody chose a private key, so nobody knows one. Only solving the discrete logarithm, which a quantum computer could do, can spend from these addresses.\n")
for i in range(3):
    ctr, pub = nums(i)
    addr = p2wpkh("bc", ripemd160(hashlib.sha256(pub).digest()))
    print(f"canary {i}: counter {ctr}\n  public key {pub.hex()}\n  address    {addr}\n")
