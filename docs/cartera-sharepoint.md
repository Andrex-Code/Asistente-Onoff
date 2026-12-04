# Cartera por TC

La pestaña **Cartera** aparece junto a **Compañía** en las coincidencias exactas de Bitrix. Lee **FACTURACION** y **YADINERO POS** del libro original. El conteo de facturas usa el número de factura dentro de la TC. El de cuotas usa solicitud y número de cuota. Conserva los sufijos de la TC.

## Conexión

1. Registrar una aplicación de servidor en Microsoft Entra con permiso de aplicación `Files.SelectedOperations.Selected`. Conceder a esa aplicación el rol de lectura sobre el archivo original de Cartera en SharePoint. [Permisos seleccionados de Microsoft Graph](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)
2. Configurar en el servidor `ONOFF_CARTERA_TENANT_ID`, `ONOFF_CARTERA_CLIENT_ID`, `ONOFF_CARTERA_CLIENT_SECRET`, `ONOFF_CARTERA_DRIVE_ID` y `ONOFF_CARTERA_ITEM_ID`. Los dos últimos identifican la biblioteca y el archivo de Graph. La credencial se usa exclusivamente en el servidor.
3. Incluir en `ONOFF_CARTERA_AUTHORIZED_REFERENCES` las referencias de las activaciones individuales de Bitrix autorizadas para consultar cartera, separadas por comas. Es la referencia que devuelve la emisión de la activación. La aplicación vuelve a validar que el dispositivo siga activo en cada petición.

La consulta comprueba el identificador de versión del Excel en SharePoint cada vez que se abre o actualiza la pestaña. Solo reutiliza el índice en memoria cuando coincide con la versión confirmada. Al descargar una nueva versión, comprueba de nuevo que no haya cambiado durante la lectura. Una caída de SharePoint, un cambio durante la descarga o un permiso faltante dejan la pestaña sin cifras.

Las facturas cobrables corresponden a los estados pendientes ordinarios, por retiro y de primera cuota con fecha de emisión, número e importe positivo. Una factura mixta aparece en una sola fila. Las cuotas del crédito POS provienen de la hoja de crédito y requieren un saldo positivo, vencimiento e identificador de cuota. Las filas contradictorias o incompletas se indican por separado.
