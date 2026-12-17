#!/usr/bin/env python3
"""V11.9: local-only format audit; NOT a registration importer."""

import argparse
import base64
import binascii
import getpass
import ipaddress
import re
import sys


class InvalidRegistration(ValueError):
    pass


def account_from_base64(value):
    """Match the pinned core's eight-byte little-endian AccountId."""
    value = value.strip()
    try:
        raw = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        raise InvalidRegistration("Invalid PSN account Base64") from None

    if len(raw) != 8:
        raise InvalidRegistration("PSN account ID must be eight bytes")

    number = int.from_bytes(raw, "little")
    if number == 0:
        raise InvalidRegistration("PSN account ID cannot be zero")
    return number


def decode_key(value, encoding):
    """Require the caller to identify the format explicitly."""
    if encoding == "hex":
        try:
            raw = bytes.fromhex(value)
        except ValueError:
            raise InvalidRegistration("Invalid hexadecimal key") from None
    elif encoding == "base64":
        try:
            raw = base64.b64decode(value, validate=True)
        except (ValueError, binascii.Error):
            raise InvalidRegistration("Invalid Base64 key") from None
    elif encoding == "ascii":
        try:
            raw = value.encode("ascii")
        except UnicodeEncodeError:
            raise InvalidRegistration("Key is not ASCII") from None
    else:
        raise InvalidRegistration("Unsupported key encoding")

    if len(raw) != 16:
        raise InvalidRegistration("Key must decode to 16 bytes")
    if not any(raw):
        raise InvalidRegistration("All-zero key rejected")
    return raw


def validate_mac(value):
    normalized = re.sub(r"[:.-]", "", value)
    if not re.fullmatch(r"[0-9a-fA-F]{12}", normalized):
        raise InvalidRegistration("Invalid PS4 MAC address")
    if int(normalized, 16) == 0:
        raise InvalidRegistration("Zero MAC address rejected")
    return normalized.lower()


def validate_host(value):
    value = value.strip()
    if not value or len(value) > 255:
        raise InvalidRegistration("Invalid PS4 host length")
    if any(ord(c) < 33 or ord(c) > 126 for c in value):
        raise InvalidRegistration("Invalid host characters")
    try:
        if ipaddress.ip_address(value).version == 6:
            raise InvalidRegistration("PS4 IPv6 address unsupported")
    except ValueError as exc:
        if isinstance(exc, InvalidRegistration):
            raise
    return value


def validate_key_type(value):
    if not re.fullmatch(r"[0-9]+", value):
        raise InvalidRegistration("Key type must be decimal")
    number = int(value)
    if number > 0xFFFFFFFF:
        raise InvalidRegistration("Key type exceeds uint32")
    return number


def self_test():
    sample = 0x0102030405060708
    encoded = base64.b64encode(
        sample.to_bytes(8, "little")
    ).decode("ascii")

    assert account_from_base64(encoded) == sample
    assert decode_key("01" * 16, "hex") == bytes([1] * 16)
    assert decode_key(
        base64.b64encode(bytes([2] * 16)).decode(),
        "base64"
    ) == bytes([2] * 16)
    assert decode_key("ABCDEFGHIJKLMNOP", "ascii") == (
        b"ABCDEFGHIJKLMNOP"
    )
    assert validate_mac("02:00:00:00:00:01") == "020000000001"
    assert validate_host("192.0.2.10") == "192.0.2.10"
    assert validate_key_type("1") == 1

    negative_cases = [
        lambda: account_from_base64("AAAA"),
        lambda: decode_key("abcd", "hex"),
        lambda: decode_key("00" * 16, "hex"),
        lambda: validate_mac("00:00:00:00:00:00"),
        lambda: validate_host("2001:db8::1"),
        lambda: validate_key_type("-1"),
    ]
    for case in negative_cases:
        try:
            case()
        except InvalidRegistration:
            pass
        else:
            raise AssertionError("Invalid input accepted")

    print("V11_LOCAL_REGISTRATION_PASS")
    print("PSN_BASE64_LITTLE_ENDIAN=PASS")
    print("HEX_BASE64_ASCII_KEYS=PASS")
    print("KEY_LENGTH=16")
    print("MAC_HOST_VALIDATION=PASS")
    print("INVALID_INPUT_REJECTION=PASS")
    print("REAL_SECRETS=NOT_USED")
    print("NATIVE_IMPORT=NOT_ATTEMPTED")


def interactive():
    print("Local-only format validation.")
    print("No files written; no network or GitHub uploads.")
    print("Enter actual secrets only on a trusted local machine.")
    print("This is not secure memory storage or a production importer.")

    try:
        account = getpass.getpass("Base64 PSN account ID: ")
        account_from_base64(account)

        mac = input("PS4 MAC address: ")
        validate_mac(mac)

        host = input("PS4 host/IP: ")
        validate_host(host)

        key_type = input("Confirmed numeric key type: ")
        validate_key_type(key_type)

        print("Key formats: hex, base64, ascii")
        reg_format = input("Registration key format: ").strip().lower()
        reg = getpass.getpass("Registration key (hidden): ")
        decode_key(reg, reg_format)

        rp_format = input("Remote Play key format: ").strip().lower()
        rp = getpass.getpass("Remote Play key (hidden): ")
        decode_key(rp, rp_format)

        print("LOCAL_REGISTRATION_FORMAT=VALID")
        print("ACCOUNT_ENCODING=VALID")
        print("CONSOLE_IDENTITY=VALID")
        print("KEY_LENGTHS=VALID")
        print("KEY_TYPE=VALIDATED_AS_NUMBER")
        print("PAIRING_AUTHENTICITY=NOT_VERIFIED")
        print("REAL_CONNECTION=NOT_ATTEMPTED")

    except (InvalidRegistration, EOFError, KeyboardInterrupt) as exc:
        print(
            "LOCAL_REGISTRATION_FORMAT=INVALID",
            file=sys.stderr
        )
        if isinstance(exc, InvalidRegistration):
            print(str(exc), file=sys.stderr)
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--interactive", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        self_test()
    else:
        interactive()


if __name__ == "__main__":
    main()
