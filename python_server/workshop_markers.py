import re
import unicodedata
from typing import Any, Dict, Iterable, Set


_IN_PROGRESS = re.compile(
    r"\b(EXECUCAO|ANDAMENTO|REPARO|MANUTENCAO|TESTE|HIGIENIZACAO|PINTURA|"
    r"AGUARDANDO|ABERTO|ANALISE|REPROCESSO|ORCAMENTO|CHECKLIST|RETORNO|PECAS)\b"
)
_COMPLETED = re.compile(r"\bCONCLUID[OA]\b")


def _normalize_text(value: Any) -> str:
    decomposed = unicodedata.normalize("NFD", str(value or ""))
    without_accents = "".join(char for char in decomposed if unicodedata.category(char) != "Mn")
    return without_accents.upper()


def normalize_rg_for_lookup(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def _field_map(order: Dict[str, Any]) -> Dict[str, Any]:
    return {
        re.sub(r"[^a-z0-9]", "", _normalize_text(key).lower()): value
        for key, value in order.items()
    }


def workshop_order_is_open(order: Dict[str, Any]) -> bool:
    fields = _field_map(order)
    lifecycle = " ".join(
        str(fields.get(key, "") or "")
        for key in ("situacaoatual", "statusos")
    )
    normalized_lifecycle = _normalize_text(lifecycle)
    return bool(_IN_PROGRESS.search(normalized_lifecycle) or not _COMPLETED.search(normalized_lifecycle))


def get_active_workshop_rg_set(orders: Iterable[Any]) -> Set[str]:
    marked: Set[str] = set()
    for raw_order in orders:
        if not isinstance(raw_order, dict):
            continue
        fields = _field_map(raw_order)
        has_workshop_os = any(
            str(fields.get(key) if fields.get(key) is not None else "").strip()
            for key in ("osorcamento", "osreprocesso")
        )
        if has_workshop_os and workshop_order_is_open(raw_order):
            rg = normalize_rg_for_lookup(fields.get("rg"))
            if rg:
                marked.add(rg)
    return marked
