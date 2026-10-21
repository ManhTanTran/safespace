import json
from pathlib import Path
import subprocess
import sys
import yaml

ROOT = Path(__file__).resolve().parents[2]
LABELS = ['toxic','severe_toxic','obscene','threat','insult','identity_hate']


def load_json(p): return json.loads((ROOT / p).read_text(encoding='utf-8'))
def load_yaml(p): return yaml.safe_load((ROOT / p).read_text(encoding='utf-8'))


def test_label_schema_in_model_and_policy():
    s=load_json('contracts/label_schema.v1.json')
    m=load_json('ml-service/model_bundle/model_manifest.draft.json')
    p=load_yaml('config/routing_policy_v1.candidate.yaml')
    assert s['labels']==m['label_order']==p['schema']['labels']==LABELS


def test_candidate_blocked_until_approved():
    m=load_json('ml-service/model_bundle/model_manifest.draft.json')
    p=load_yaml('config/routing_policy_v1.candidate.yaml')
    assert not m['activation_allowed'] and not p['activation_allowed']
    assert m['artifacts']['model_sha256'] is None
    assert p['quality_gate']['measured_on_locked_policy_test'] is None


def test_thresholds_are_validation_only_values():
    p=load_yaml('config/routing_policy_v1.candidate.yaml')
    assert p['thresholds']==dict(zip(LABELS,[.55,.25,.5,.2,.5,.3]))
    assert 'validation' in p['source']['method']


def test_ml_contract_exact_label_fields():
    api=load_yaml('contracts/ml-inference.openapi.yaml')
    s=api['components']['schemas']['ToxicityScores']
    assert s['required']==LABELS
    assert set(s['properties'])==set(LABELS)
    assert s['additionalProperties'] is False
    for k in LABELS:
        assert s['properties'][k]['minimum']==0
        assert s['properties'][k]['maximum']==1


def test_internal_api_does_not_mutate_comment():
    api=load_yaml('contracts/ml-inference.openapi.yaml')
    assert '/infer' in api['paths']
    assert not any('/comment' in p for p in api['paths'])


def test_public_api_contains_phase0_agreed_routes():
    api=load_yaml('contracts/backend.openapi.yaml')
    required=['/api/comments','/api/comments/{comment_id}','/api/moderation/queue',
              '/api/moderation/cases/{case_id}/decision','/api/moderation/cases/{case_id}/brief',
              '/api/comments/{comment_id}/appeals']
    assert set(required).issubset(api['paths'])


def test_contract_checker_script():
    out = subprocess.run([sys.executable,str(ROOT/'scripts/validate_phase0.py')],cwd=ROOT,capture_output=True,text=True)
    assert out.returncode==0, out.stderr
    assert 'NOT deploy-approved' in out.stdout
