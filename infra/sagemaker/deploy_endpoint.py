"""Creates the SageMaker resources for one of the two sig-structuring
endpoints — PaddleOCR-VL or MedGemma — each an independent, single-
container Async Inference endpoint, scaled to zero when idle.

Two independent endpoints, not one shared endpoint, after two other designs
both hit real, confirmed failures:
  - A two-container Serial Inference Pipeline behind one Async endpoint:
    rejected outright by SageMaker — `CreateEndpointConfig` fails with
    "Multi-Container is not supported when specifying an
    AsyncInferenceConfig".
  - Both models merged into one container/process: hit a real CUDA
    conflict — PaddleOCR-VL's internal worker-forking (paddlex) inherits a
    broken CUDA context if torch/MedGemma already initialized one in the
    same process first, failing with `CUDNN_STATUS_NOT_INITIALIZED`.

Two fully separate containers/processes/endpoints sidesteps both problems,
at the accepted cost of two independent cold starts per request instead of
one: parser-worker invokes the paddleocr-vl endpoint, awaits its SNS
result, then invokes the medgemma endpoint with that result as input, and
awaits its SNS result. See infra/sagemaker/README.md for the full writeup.

This script only defines/creates AWS resources — it does not build or push
the container images. Build+push each image under containers/*/ to your own
ECR repos first (see README.md).

Usage:
    python deploy_endpoint.py --model paddleocr-vl --dry-run
    python deploy_endpoint.py --model paddleocr-vl
    python deploy_endpoint.py --model medgemma --dry-run
    python deploy_endpoint.py --model medgemma

Required env vars, common to both (see README.md for the full list):
    AWS_REGION
    SAGEMAKER_EXECUTION_ROLE_ARN
    S3_ASYNC_OUTPUT_PATH

Required env vars, per --model:
    paddleocr-vl: PADDLEOCR_VL_IMAGE_URI, SNS_PADDLEOCR_VL_SUCCESS_TOPIC_ARN,
                  SNS_PADDLEOCR_VL_ERROR_TOPIC_ARN
    medgemma:     MEDGEMMA_IMAGE_URI, SNS_MEDGEMMA_SUCCESS_TOPIC_ARN,
                  SNS_MEDGEMMA_ERROR_TOPIC_ARN, HF_TOKEN
"""

import argparse
import json
import os
import sys

MODELS = {
    "paddleocr-vl": {
        "image_env": "PADDLEOCR_VL_IMAGE_URI",
        "endpoint_name_env": "PADDLEOCR_VL_ENDPOINT_NAME",
        "endpoint_name_default": "prescription-bot-paddleocr-vl",
        "instance_type_env": "PADDLEOCR_VL_INSTANCE_TYPE",
        # ml.g4dn.xlarge (T4) — one tier below medgemma's ml.g4dn.2xlarge,
        # which has an identical GPU (same T4, same 16GB VRAM) and differs
        # only in host CPU/RAM. PaddleOCR-VL is 0.9B (~2GB), so 16GB of
        # system RAM is ample; medgemma's 4B keeps the larger tier for
        # load-time headroom.
        #
        # The two tiers have separate service quotas (2 each), so both
        # endpoints run on GPU without contending — which was the original
        # reason this one was put on CPU. That choice cost a measured 423
        # seconds per page: PaddleOCR-VL generates markdown token by token
        # like any autoregressive model, and is not the ~1s detect+recognise
        # pipeline the name suggests.
        "instance_type_default": "ml.g4dn.xlarge",
        "sns_success_env": "SNS_PADDLEOCR_VL_SUCCESS_TOPIC_ARN",
        "sns_error_env": "SNS_PADDLEOCR_VL_ERROR_TOPIC_ARN",
        "needs_hf_token": False,
    },
    "medgemma": {
        "image_env": "MEDGEMMA_IMAGE_URI",
        "endpoint_name_env": "MEDGEMMA_ENDPOINT_NAME",
        "endpoint_name_default": "prescription-bot-medgemma",
        "instance_type_env": "MEDGEMMA_INSTANCE_TYPE",
        # ml.g4dn.2xlarge (T4, Turing cc 7.5). Chosen over ml.g5.xlarge
        # because g4dn is confirmed offered in ap-southeast-1 at the EC2
        # level (`describe-instance-type-offerings`) while g5 is not — even
        # though SageMaker's ml.* fleet is separate capacity and the g5
        # endpoint did run. Being able to verify availability is worth more
        # here than A10G's extra speed for a 4B model.
        #
        # Note for anyone reading the git history: an earlier version of
        # this comment blamed g5's regional absence for the endpoint running
        # on CPU. That was wrong. The real cause was an unpinned
        # `pip install torch` resolving to a CUDA 13.0 build against a
        # CUDA 12.6 driver, which made torch refuse the GPU on ANY instance
        # type — see the cu126 index note in containers/medgemma/Dockerfile.
        #
        # T4 is pre-Ampere, so inference.py uses float16 rather than
        # bfloat16 — see the dtype note there.
        "instance_type_default": "ml.g4dn.2xlarge",
        "sns_success_env": "SNS_MEDGEMMA_SUCCESS_TOPIC_ARN",
        "sns_error_env": "SNS_MEDGEMMA_ERROR_TOPIC_ARN",
        "needs_hf_token": True,
    },
}


def load_config(model_key):
    spec = MODELS[model_key]
    required = [
        "AWS_REGION",
        "SAGEMAKER_EXECUTION_ROLE_ARN",
        "S3_ASYNC_OUTPUT_PATH",
        spec["image_env"],
        spec["sns_success_env"],
        spec["sns_error_env"],
    ]
    if spec["needs_hf_token"]:
        required.append("HF_TOKEN")

    missing = [key for key in required if not os.environ.get(key)]
    if missing:
        raise SystemExit(f"Missing required env var(s): {', '.join(missing)}")

    config = {key: os.environ[key] for key in required}
    config["ENDPOINT_NAME"] = os.environ.get(
        spec["endpoint_name_env"], spec["endpoint_name_default"]
    )
    config["INSTANCE_TYPE"] = os.environ.get(
        spec["instance_type_env"], spec["instance_type_default"]
    )
    return config


def build_model_request(model_key, config):
    spec = MODELS[model_key]
    container = {"Image": config[spec["image_env"]]}
    if spec["needs_hf_token"]:
        # google/medgemma-4b-it is a gated model on Hugging Face — the
        # container needs a token from an account that accepted the
        # Health AI Developer Foundation terms to download it.
        container["Environment"] = {"HF_TOKEN": config["HF_TOKEN"]}

    return {
        "ModelName": f"{config['ENDPOINT_NAME']}-model",
        "ExecutionRoleArn": config["SAGEMAKER_EXECUTION_ROLE_ARN"],
        "PrimaryContainer": container,
    }


def build_endpoint_config_request(model_key, config):
    spec = MODELS[model_key]
    endpoint_name = config["ENDPOINT_NAME"]
    return {
        "EndpointConfigName": f"{endpoint_name}-config",
        "ProductionVariants": [
            {
                "VariantName": "primary",
                "ModelName": f"{endpoint_name}-model",
                "InstanceType": config["INSTANCE_TYPE"],
                "InitialInstanceCount": 1,
            }
        ],
        "AsyncInferenceConfig": {
            "OutputConfig": {
                # Each model gets its own subfolder under the shared output
                # path so the two endpoints' results never collide.
                "S3OutputPath": f"{config['S3_ASYNC_OUTPUT_PATH'].rstrip('/')}/{model_key}",
                "NotificationConfig": {
                    "SuccessTopic": config[spec["sns_success_env"]],
                    "ErrorTopic": config[spec["sns_error_env"]],
                },
            },
            "ClientConfig": {
                # Conservative default: each model now has its own instance
                # (not sharing GPU with another model like the merged
                # single-container design did), but still serialized to
                # avoid concurrent-request GPU memory contention within a
                # single model's own generate()/predict() calls.
                "MaxConcurrentInvocationsPerInstance": 1
            },
        },
    }


def build_endpoint_request(config):
    endpoint_name = config["ENDPOINT_NAME"]
    return {
        "EndpointName": endpoint_name,
        "EndpointConfigName": f"{endpoint_name}-config",
    }


def build_scalable_target_request(config):
    endpoint_name = config["ENDPOINT_NAME"]
    return {
        "ServiceNamespace": "sagemaker",
        "ResourceId": f"endpoint/{endpoint_name}/variant/primary",
        "ScalableDimension": "sagemaker:variant:DesiredInstanceCount",
        # Scale-to-zero between requests; MaxCapacity stays at 1 since this
        # is a portfolio project with no need for horizontal scale-out.
        "MinCapacity": 0,
        "MaxCapacity": 1,
    }


def build_target_tracking_policy_request(config):
    # ApproximateBacklogSizePerInstance is a *custom* CloudWatch metric for
    # async endpoints, not an Application Auto Scaling PredefinedMetricType
    # — confirmed via a real PutScalingPolicy rejection, then verified
    # against AWS's own async-inference autoscaling doc for the correct
    # CustomizedMetricSpecification shape.
    endpoint_name = config["ENDPOINT_NAME"]
    return {
        "PolicyName": f"{endpoint_name}-backlog-target-tracking",
        "ServiceNamespace": "sagemaker",
        "ResourceId": f"endpoint/{endpoint_name}/variant/primary",
        "ScalableDimension": "sagemaker:variant:DesiredInstanceCount",
        "PolicyType": "TargetTrackingScaling",
        "TargetTrackingScalingPolicyConfiguration": {
            "TargetValue": 5.0,
            "CustomizedMetricSpecification": {
                "MetricName": "ApproximateBacklogSizePerInstance",
                "Namespace": "AWS/SageMaker",
                "Dimensions": [{"Name": "EndpointName", "Value": endpoint_name}],
                "Statistic": "Average",
            },
            # Cold start is ~1-3 min; give scale-in a long cooldown so we
            # don't tear the instance down (and re-pay the cold start)
            # between closely spaced requests.
            "ScaleInCooldown": 600,
            "ScaleOutCooldown": 0,
        },
    }


def build_scale_from_zero_policy_request(config):
    # Target tracking alone reacts slowly to the very first request after
    # scaling to zero — there's no metric data yet to evaluate against, so
    # a lone request can sit queued for a while before the endpoint wakes
    # up. AWS's own async-inference autoscaling doc recommends this second
    # StepScaling policy (paired with a CloudWatch alarm below) so one
    # queued request triggers an immediate scale-out.
    endpoint_name = config["ENDPOINT_NAME"]
    return {
        "PolicyName": f"{endpoint_name}-scale-from-zero",
        "ServiceNamespace": "sagemaker",
        "ResourceId": f"endpoint/{endpoint_name}/variant/primary",
        "ScalableDimension": "sagemaker:variant:DesiredInstanceCount",
        "PolicyType": "StepScaling",
        "StepScalingPolicyConfiguration": {
            "AdjustmentType": "ChangeInCapacity",
            "MetricAggregationType": "Average",
            "Cooldown": 300,
            "StepAdjustments": [{"MetricIntervalLowerBound": 0, "ScalingAdjustment": 1}],
        },
    }


def build_scale_from_zero_alarm_request(config, alarm_action_arn):
    endpoint_name = config["ENDPOINT_NAME"]
    return {
        "AlarmName": f"{endpoint_name}-has-backlog-without-capacity",
        "MetricName": "HasBacklogWithoutCapacity",
        "Namespace": "AWS/SageMaker",
        "Statistic": "Average",
        "EvaluationPeriods": 2,
        "DatapointsToAlarm": 2,
        "Threshold": 1,
        "ComparisonOperator": "GreaterThanOrEqualToThreshold",
        "TreatMissingData": "missing",
        "Dimensions": [{"Name": "EndpointName", "Value": endpoint_name}],
        "Period": 60,
        "AlarmActions": [alarm_action_arn],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, choices=sorted(MODELS.keys()))
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print the request payloads instead of calling AWS.",
    )
    args = parser.parse_args()

    config = load_config(args.model)

    model_req = build_model_request(args.model, config)
    endpoint_config_req = build_endpoint_config_request(args.model, config)
    endpoint_req = build_endpoint_request(config)
    scalable_target_req = build_scalable_target_request(config)
    target_tracking_req = build_target_tracking_policy_request(config)
    scale_from_zero_policy_req = build_scale_from_zero_policy_request(config)

    if args.dry_run:
        for label, req in [
            ("create_model", model_req),
            ("create_endpoint_config", endpoint_config_req),
            ("create_endpoint", endpoint_req),
            ("register_scalable_target", scalable_target_req),
            ("put_scaling_policy (target tracking)", target_tracking_req),
            ("put_scaling_policy (scale from zero)", scale_from_zero_policy_req),
            (
                "put_metric_alarm (scale from zero)",
                build_scale_from_zero_alarm_request(config, "<POLICY_ARN_FROM_PREVIOUS_CALL>"),
            ),
        ]:
            print(f"--- {label} ---")
            print(json.dumps(req, indent=2))
        return

    import boto3

    region = config["AWS_REGION"]
    sm = boto3.client("sagemaker", region_name=region)
    aas = boto3.client("application-autoscaling", region_name=region)
    cw = boto3.client("cloudwatch", region_name=region)

    endpoint_name = config["ENDPOINT_NAME"]
    tag = f"[{args.model}]"

    print(f"{tag} Creating model {model_req['ModelName']}...")
    sm.create_model(**model_req)

    print(f"{tag} Creating endpoint config {endpoint_config_req['EndpointConfigName']}...")
    sm.create_endpoint_config(**endpoint_config_req)

    print(f"{tag} Creating endpoint {endpoint_name}...")
    sm.create_endpoint(**endpoint_req)

    # create_endpoint returns immediately; the instance is provisioned in
    # the background (image pull + first-time model weight downloads, since
    # they aren't baked into the image). Autoscaling registration requires
    # the endpoint to already be InService, so wait for that instead of
    # racing it.
    print(f"{tag} Waiting for endpoint to reach InService (can take a while —")
    print(f"{tag} model weights download at container startup, not build time)...")
    waiter = sm.get_waiter("endpoint_in_service")
    waiter.wait(EndpointName=endpoint_name, WaiterConfig={"Delay": 30, "MaxAttempts": 120})

    print(f"{tag} Registering scalable target...")
    aas.register_scalable_target(**scalable_target_req)

    print(f"{tag} Putting target-tracking scaling policy...")
    aas.put_scaling_policy(**target_tracking_req)

    print(f"{tag} Putting scale-from-zero step-scaling policy...")
    scale_from_zero_policy = aas.put_scaling_policy(**scale_from_zero_policy_req)

    print(f"{tag} Creating CloudWatch alarm to trigger scale-from-zero...")
    cw.put_metric_alarm(
        **build_scale_from_zero_alarm_request(config, scale_from_zero_policy["PolicyARN"])
    )

    print(f"{tag} Done. Endpoint {endpoint_name} is up with autoscaling configured.")


if __name__ == "__main__":
    sys.exit(main())
