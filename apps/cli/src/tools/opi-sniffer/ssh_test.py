import paramiko
import sys

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
try:
    client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)
    stdin, stdout, stderr = client.exec_command('whoami; echo CONNECTED')
    print(stdout.read().decode())
    err = stderr.read().decode()
    if err:
        print("STDERR:", err, file=sys.stderr)
    client.close()
except Exception as e:
    print(f"Error: {e}", file=sys.stderr)
    sys.exit(1)
