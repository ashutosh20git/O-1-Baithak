import json
import os
import zlib

import boto3

db = boto3.client("dynamodb")


def reply(status, data):
    return {"statusCode": status, "headers": {"Content-Type": "application/json",
            "Cache-Control": "no-store"}, "body": json.dumps(data, ensure_ascii=False)}


def handler(event, context):
    owner = event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims", {}).get("sub")
    if not owner:
        return reply(401, {})
    key = {"owner": {"S": owner}}
    table = os.environ["TABLE"]
    try:
        body = json.loads(event.get("body") or "{}")
    except (ValueError, TypeError):
        return reply(400, {})
    if not isinstance(body, dict):
        return reply(400, {})
    if body.get("action") == "load":
        item = db.get_item(TableName=table, Key=key, ConsistentRead=True).get("Item")
        if not item:
            return reply(200, {"version": 0, "data": {}})
        return reply(200, {"version": int(item["version"]["N"]),
                           "data": json.loads(zlib.decompress(item["data"]["B"]))})
    version = body.get("version")
    data = body.get("data")
    if (body.get("action") != "save" or type(version) is not int or not 0 <= version < 2**53
            or not isinstance(data, dict) or set(data) - {"plan", "requirements"}
            or not all(isinstance(value, dict) for value in data.values())):
        return reply(400, {})
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    packed = zlib.compress(raw)
    if len(raw) > 2000000 or len(packed) > 400000:
        return reply(413, {})
    try:
        db.put_item(TableName=table, Item={**key, "data": {"B": packed},
                    "version": {"N": str(version + 1)}},
                    ConditionExpression="attribute_not_exists(#v) OR #v = :v" if version == 0 else "#v = :v",
                    ExpressionAttributeNames={"#v": "version"},
                    ExpressionAttributeValues={":v": {"N": str(version)}})
    except db.exceptions.ConditionalCheckFailedException:
        return reply(409, {})
    return reply(200, {"version": version + 1})
