import unittest

from workshop_markers import get_active_workshop_rg_set, normalize_rg_for_lookup


class WorkshopMarkerTests(unittest.TestCase):
    def test_scans_manual_and_imported_os_fields_and_excludes_completed_orders(self):
        orders = [
            {
                "ID": "budget",
                "RG": "RG.100",
                "OS Orçamento": "ORC-100",
                "Situação Atual": "EM EXECUÇÃO",
            },
            {
                "id": "reprocess",
                "rg": "rg 200",
                "osReprocesso": "REP-200",
                "statusOS": "AGUARDANDO PEÇAS",
            },
            {
                "id": "numeric-import",
                "rg": "RG-250",
                "OS Orçamento": 250,
                "situacaoAtual": "AGUARDANDO",
            },
            {
                "id": "completed",
                "rg": "RG-300",
                "osOrcamento": "ORC-300",
                "situacaoAtual": "CONCLUÍDO",
            },
            {
                "id": "reopened",
                "rg": "RG-400",
                "osOrcamento": "ORC-400",
                "situacaoAtual": "CONCLUIDO",
                "statusOS": "EM REPARO",
            },
            {
                "id": "completed-plural",
                "rg": "RG-450",
                "osOrcamento": "ORC-450",
                "statusOS": "CONCLUÍDOS NA OFICINA",
            },
            {"id": "missing-os", "rg": "RG-500", "situacaoAtual": "EM ABERTO"},
        ]

        self.assertEqual(get_active_workshop_rg_set(orders), {"RG100", "RG200", "RG250"})
        self.assertEqual(normalize_rg_for_lookup(" rg.100 "), "RG100")
        self.assertEqual(normalize_rg_for_lookup("RG-Á100"), "RG100")

    def test_ignores_invalid_order_records_without_losing_valid_markers(self):
        self.assertEqual(
            get_active_workshop_rg_set(
                [
                    None,
                    "not an order",
                    {"rg": "RG-1", "osReprocesso": "RP-1"},
                ]
            ),
            {"RG1"},
        )


if __name__ == "__main__":
    unittest.main()
