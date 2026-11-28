import unittest

from cvhj.spelregels import schat_prijs


class TestPrijs(unittest.TestCase):
    def test_stappen_en_grenzen(self):
        self.assertEqual(schat_prijs(4.0), 1.25)
        self.assertEqual(schat_prijs(7.5), 2.25)
        self.assertEqual(schat_prijs(0.0), 1.0)
        self.assertEqual(schat_prijs(20.0), 4.5)


if __name__ == "__main__":
    unittest.main()
