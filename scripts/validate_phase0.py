from pathlib import Path
import json
import yaml

ROOT = Path(__file__).resolve().parents[1]
LABELS = ['toxic','severe_toxic','obscene','threat','insult','identity_hate']


def main():
    label = json.loads((ROOT/'contracts/label_schema.v1.json').read_text(encoding='utf-8'))
    manifest = json.loads((ROOT/'ml-service/model_bundle/model_manifest.draft.json').read_text(encoding='utf-8'))
    policy = yaml.safe_load((ROOT/'config/routing_policy_v1.candidate.yaml').read_text(encoding='utf-8'))
    ml = yaml.safe_load((ROOT/'contracts/ml-inference.openapi.yaml').read_text(encoding='utf-8'))
    backend = yaml.safe_load((ROOT/'contracts/backend.openapi.yaml').read_text(encoding='utf-8'))
    assert LABELS == label['labels'] == manifest['label_order'] == policy['schema']['labels']
    assert set(policy['thresholds']) == set(LABELS)
    assert all(0 <= x <= 1 for x in policy['thresholds'].values())
    assert manifest['activation_allowed'] is False and policy['activation_allowed'] is False
    assert manifest['model_sha256'] == '03b8809bf11b2c516e3f74fb0b454eeab02953510cf4da179ed96f3678c5a250'
    assert manifest['preprocessing_verified'] is True
    assert ml['paths']['/infer']['post']['operationId'] == 'inferToxicity'
    scores = ml['components']['schemas']['ToxicityScores']
    assert scores['required'] == LABELS
    assert set(scores['properties']) == set(LABELS)
    response = ml['paths']['/infer']['post']['responses']['200']
    assert response['headers']['X-Preprocessing-Version']['required'] is True
    assert backend['paths']['/api/comments']['post']['operationId'] == 'submitComment'
    assert backend['paths']['/api/moderation/cases/{case_id}/decision']['post']['operationId'] == 'decideCase'
    assert '201' in backend['paths']['/api/comments']['post']['responses']
    assert '202' in backend['paths']['/api/comments']['post']['responses']
    print('Phase-0 contracts structurally consistent. NOT deploy-approved.')

if __name__ == '__main__':
    main()
