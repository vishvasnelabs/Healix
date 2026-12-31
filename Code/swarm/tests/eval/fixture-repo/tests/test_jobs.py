import os
import sys
import types
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from app.jobs import job_rows


class JobRowsTest(unittest.TestCase):
    def test_handles_none_rows(self):
        self.assertEqual(job_rows(None), [])

    def test_reads_ids(self):
        self.assertEqual(job_rows([types.SimpleNamespace(id=7)]), [7])


if __name__ == '__main__':
    unittest.main()
