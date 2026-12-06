import ipaddress
import json
import socket
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

from paths import ensure_tec_directories


def get_lan_ipv4_addresses() -> List[Dict[str, str]]:
    found: List[Dict[str, str]] = []
    seen = set()
    try:
        hostname = socket.gethostname()
        for ip in socket.gethostbyname_ex(hostname)[2]:
            if not ip.startswith("127.") and ip not in seen:
                seen.add(ip)
                found.append({"interface": "Rede Local", "ip": ip})
    except Exception:
        pass
    # Also probe UDP socket to catch active LAN IP if hostname resolution only returned loopback
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127.") and ip not in seen:
                seen.add(ip)
                found.append({"interface": "Rede Principal", "ip": ip})
    except Exception:
        pass
    return found


def _expected_sans() -> List[str]:
    sans = ["localhost", "127.0.0.1"]
    try:
        hn = socket.gethostname()
        if hn and hn not in sans:
            sans.append(hn)
    except Exception:
        pass
    for item in get_lan_ipv4_addresses():
        if item["ip"] not in sans:
            sans.append(item["ip"])
    return sans


def ensure_local_https_certificate(force_regenerate: bool = False) -> Dict[str, Any]:
    paths = ensure_tec_directories()
    cert_dir = Path(paths["certs"])
    cert_path = cert_dir / "tec_local.crt"
    key_path = cert_dir / "tec_local.key"
    meta_path = cert_dir / "tec_local.meta.json"
    desired_sans = _expected_sans()

    if not force_regenerate and cert_path.exists() and key_path.exists() and meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            expires_at = meta.get("expiresAt", "")
            exp_dt = datetime.fromisoformat(expires_at.replace("Z", "+00:00")) if expires_at else None
            stored_sans = meta.get("sans") or []
            all_present = all(s in stored_sans for s in desired_sans)
            if exp_dt and exp_dt > datetime.now(timezone.utc) + timedelta(days=30) and all_present:
                return {
                    "exists": True,
                    "certPath": str(cert_path),
                    "keyPath": str(key_path),
                    "fingerprint": meta.get("fingerprint", ""),
                    "expiresAt": expires_at,
                    "sans": stored_sans,
                }
        except Exception:
            pass

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=825)

    subject = issuer = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "ESTOQUE TEC Local LAN"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "REFRIMAXX TEC"),
        x509.NameAttribute(NameOID.COUNTRY_NAME, "BR"),
    ])

    alt_names: List[x509.GeneralName] = []
    for s in desired_sans:
        try:
            alt_names.append(x509.IPAddress(ipaddress.ip_address(s)))
        except ValueError:
            alt_names.append(x509.DNSName(s))

    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(expires)
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=True,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=True,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .add_extension(x509.SubjectAlternativeName(alt_names), critical=False)
        .sign(key, hashes.SHA256())
    )

    cert_pem = cert.public_bytes(serialization.Encoding.PEM)
    key_pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=serialization.NoEncryption(),
    )
    cert_path.write_bytes(cert_pem)
    key_path.write_bytes(key_pem)

    fp_raw = cert.fingerprint(hashes.SHA256()).hex().upper()
    fingerprint = ":".join(fp_raw[i : i + 2] for i in range(0, len(fp_raw), 2))
    meta_out = {
        "fingerprint": fingerprint,
        "expiresAt": expires.isoformat(),
        "sans": desired_sans,
        "generatedAt": now.isoformat(),
    }
    meta_path.write_text(json.dumps(meta_out, indent=2), encoding="utf-8")

    return {
        "exists": True,
        "certPath": str(cert_path),
        "keyPath": str(key_path),
        "fingerprint": fingerprint,
        "expiresAt": expires.isoformat(),
        "sans": desired_sans,
    }
