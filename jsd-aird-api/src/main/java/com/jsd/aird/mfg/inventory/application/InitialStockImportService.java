package com.jsd.aird.mfg.inventory.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.jsd.aird.mfg.inventory.application.port.InventoryRepository;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.*;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class InitialStockImportService {
    private AuthorizationService authorization;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setAuthorization(AuthorizationService authorization){this.authorization=authorization;}
    private com.jsd.aird.shared.resource.IsolatedDocumentTasks isolated;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setIsolated(com.jsd.aird.shared.resource.IsolatedDocumentTasks isolated) { this.isolated = isolated; }
    private final InventoryRepository repository;
    private final InventoryService inventory;
    private final ObjectMapper mapper;
    public InitialStockImportService(InventoryRepository repository,InventoryService inventory,ObjectMapper mapper){this.repository=repository;this.inventory=inventory;this.mapper=mapper;}

    private JsonNode cells(MultipartFile file)throws java.io.IOException {
        if(isolated!=null)return isolated.execute("inventory-cells",file.getInputStream(),null,JsonNode.class);
        var result=mapper.createArrayNode();
        try(var workbook=new XSSFWorkbook(file.getInputStream())){
            var sheet=workbook.getSheetAt(0);var format=new DataFormatter();
            for(int i=0;i<=sheet.getLastRowNum();i++){
                var values=result.addArray();var row=sheet.getRow(i);
                for(int column=0;column<9;column++)values.add(row==null?"":format.formatCellValue(row.getCell(column)));
            }
        }
        return result;
    }

    public ImportView upload(MultipartFile file){
        if(file==null||file.isEmpty())throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"请选择 XLSX 文件");
        var actor=ActorContext.required();var rows=mapper.createArrayNode();var errors=mapper.createArrayNode();
        String fileSha256;
        try(var stream=file.getInputStream()){
            fileSha256=java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(stream.readAllBytes()));
        }catch(Exception e){throw new ApiException(ApiErrorCode.BAD_REQUEST,"无法读取 XLSX 文件",e);}
        var previous=repository.findImportByFile(actor.organizationId(),fileSha256);
        if(previous.isPresent()){
            var prior=get(previous.get().id());
            if(!"COMMITTED".equals(prior.status()))return prior;
            var marked=prior.rows().deepCopy();
            for(var row:marked)((com.fasterxml.jackson.databind.node.ObjectNode)row)
                    .put("duplicate",true).put("duplicateReason","该文件已导入");
            return new ImportView(prior.id(),prior.status(),marked,prior.errors(),prior.committedAt());
        }
        var seen=new HashSet<String>();var products=new HashMap<String,String>();
        try{
            var parsed=cells(file);
            if(parsed.isEmpty())throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"第一张工作表没有表头，请使用期初库存导入模板");
            var header=parsed.get(0);var legacy="库存域".equals(cell(header,1))||"scope".equalsIgnoreCase(cell(header,1));
            Map<String,Integer> columns=legacy?Map.of():columns(header);
            if(!legacy){
                var requiredHeaders=java.util.List.of("productName","category","scope","batchNo","quantity","unit","storageLocation");
                if(requiredHeaders.stream().anyMatch(field->!columns.containsKey(field)))throw new ApiException(ApiErrorCode.VALIDATION_ERROR,
                        "文件格式不符合期初库存导入要求，请使用导入模板重新上传");
            }
            for(int i=1;i<parsed.size();i++){
                var source=parsed.get(i);var code=value(source,columns,"productCode",0,legacy);
                if(blank(source))continue;
                var scope=value(source,columns,"scope",1,legacy).toUpperCase();
                if("研发库存".equals(scope))scope="RND";
                if("生产库存".equals(scope))scope="PRODUCTION";
                var quantity=value(source,columns,"quantity",2,legacy);
                var date=value(source,columns,"businessDate",3,legacy);
                var name=legacy?"":value(source,columns,"productName",-1,false);
                var category=legacy?"":value(source,columns,"category",-1,false);
                if(!legacy&&code.isBlank()&&!name.isBlank()){
                    try{
                        var matches=repository.productOptionsExact(actor.organizationId(),Scope.valueOf(scope),name);
                        if(matches.size()>1)error(errors,i+1,"productName","同名物料不唯一，请填写物料编码");
                        code=matches.size()==1?matches.get(0).code():"IMP-"+UUID.nameUUIDFromBytes((name+"|"+category+"|"+scope).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString().replace("-","").substring(0,16).toUpperCase();
                    }catch(IllegalArgumentException ignored){/* scope validation below reports the error */}
                }
                var batch=legacy?"LEGACY":value(source,columns,"batchNo",-1,false);
                var location=legacy?"UNASSIGNED":value(source,columns,"storageLocation",-1,false);
                if(location.isBlank())location="UNASSIGNED";
                var unit=legacy?"KG":value(source,columns,"unit",-1,false).toUpperCase();
                if("吨".equals(unit))unit="T";
                var item=rows.addObject().put("rowNumber",i+1).put("productCode",code).put("productName",name)
                        .put("category",category).put("scope",scope).put("batchNo",batch)
                        .put("storageLocation",location).put("quantity",quantity).put("unit",unit)
                        .put("businessDate",date);
                if(code.isBlank()||code.length()>64)error(errors,i+1,"productCode","物料编码不能为空且不能超过 64 字符");
                Scope parsedScope=null;try{parsedScope=Scope.valueOf(scope);}catch(Exception e){error(errors,i+1,"scope","库存归属须为 RND 或 PRODUCTION");}
                if(parsedScope!=null)requireImportPermission(parsedScope);
                if(!legacy&&(!Set.of("原材料","中间体","成品").contains(category)))error(errors,i+1,"category","类别须为原材料、中间体或成品");
                if(!legacy&&(name.isBlank()||name.length()>200))error(errors,i+1,"productName","物料名称不能为空且不能超过 200 字符");
                if(batch.isBlank()||batch.length()>64||!batch.matches("[!-~]+"))error(errors,i+1,"batchNo","批号须为最多 64 位英文、数字或符号");
                if(location.length()>120)error(errors,i+1,"storageLocation","库位不能超过 120 字符");
                if(!Set.of("KG","G","T").contains(unit))error(errors,i+1,"unit","单位只支持 KG、G、吨");
                try{var number=new BigDecimal(quantity);var kg="G".equals(unit)?number.movePointLeft(3):"T".equals(unit)?number.movePointRight(3):number;if(number.signum()<0||number.scale()>6||number.precision()>18||kg.scale()>6||kg.precision()-kg.scale()>14||kg.signum()>0&&kg.compareTo(new BigDecimal("0.000001"))<0)throw new NumberFormatException();}
                catch(Exception e){error(errors,i+1,"quantity","数量须为非负数字，最多 6 位小数");}
                if(!date.isBlank())try{LocalDate.parse(date);}catch(Exception e){error(errors,i+1,"businessDate","日期格式须为 yyyy-MM-dd");}
                if(!seen.add(code+"|"+scope+"|"+batch+"|"+location)){
                    item.put("duplicate",true).put("duplicateReason","文件内重复批次");
                }else if(parsedScope!=null&&!code.isBlank()&&!batch.isBlank()&&repository.lotExists(actor.organizationId(),code,parsedScope,batch,location)){
                    item.put("duplicate",true).put("duplicateReason","库存中已有该批次");
                }
                if(!legacy&&products.putIfAbsent(code,name+"|"+category+"|"+scope)!=null&&!products.get(code).equals(name+"|"+category+"|"+scope))
                    error(errors,i+1,"productCode","同一编码的名称、类别或归属不一致");
                if(!code.isBlank()){
                    var existing=repository.productByCode(actor.organizationId(),code);
                    if(existing.isPresent()){
                        item.put("productId",existing.get().id().toString());
                        if(parsedScope!=null&&!repository.productExists(actor.organizationId(),existing.get().id(),parsedScope))error(errors,i+1,"scope","已有物料的库存归属不一致");
                        if(!legacy&&!existing.get().name().equals(name))error(errors,i+1,"productCode","已有物料名称不一致");
                    }else if(legacy)error(errors,i+1,"productCode","库存物料编码不存在");
                }
            }
            if(rows.isEmpty())throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"库存文件没有数据行");
        }catch(ApiException e){throw e;}catch(Exception e){throw new ApiException(ApiErrorCode.BAD_REQUEST,"文件无法读取，请确认是有效的 .xlsx 文件，并使用期初库存导入模板",e);}
        var id=UUID.randomUUID();var status=errors.isEmpty()?"VALIDATED":"INVALID";
        repository.insertImport(id,actor.organizationId(),status,rows,errors,actor.userId(),fileSha256);
        return new ImportView(id,status,rows,errors,null);
    }

    @Transactional public ImportView commit(UUID id){
        var view=get(id);if(!"VALIDATED".equals(view.status()))throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"只有校验通过且未提交的导入可以确认");
        var actor=ActorContext.required();var products=new HashMap<String,UUID>();
        for(JsonNode row:view.rows()){
            if(row.path("duplicate").asBoolean(false))continue;
            var code=row.path("productCode").asText();var scope=Scope.valueOf(row.path("scope").asText());
            requireImportPermission(scope);
            if(repository.lotExists(actor.organizationId(),code,scope,row.path("batchNo").asText(),row.path("storageLocation").asText()))continue;
            var product=products.computeIfAbsent(code,key->repository.productByCode(actor.organizationId(),key)
                    .map(ProductOption::id).orElseGet(()->repository.createImportedProduct(actor.organizationId(),key,
                            row.path("productName").asText(),row.path("category").asText(),scope,actor.userId()).id()));
            if(!row.path("category").asText().isBlank())repository.updateImportedCategory(actor.organizationId(),product,row.path("category").asText());
            var quantity=new BigDecimal(row.path("quantity").asText());if(quantity.signum()==0)continue;
            var unit=row.path("unit").asText();var kg=switch(unit){case "G"->quantity.movePointLeft(3);case "T"->quantity.movePointRight(3);default->quantity;};
            if(kg.scale()>6||kg.precision()-kg.scale()>14)throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"换算后的 KG 数量超出范围");
            var date=row.path("businessDate").asText().isBlank()?LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")):LocalDate.parse(row.path("businessDate").asText());
            inventory.move(new Movement(product,scope,Direction.INBOUND,"OPENING_BALANCE",kg,date,
                    "OPEN-"+id+"-"+row.path("rowNumber").asInt(),"INITIAL_STOCK",id,"期初盘点导入",null,
                    row.path("batchNo").asText(),row.path("storageLocation").asText(),quantity,unit),
                    "initial-stock:"+id+":"+row.path("rowNumber").asInt());
        }
        if(repository.markImportCommitted(actor.organizationId(),id)==0)throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"导入已提交或状态已变化");
        return get(id);
    }
    public ImportView get(UUID id){var actor=ActorContext.required();var x=repository.findImport(actor.organizationId(),id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"期初库存导入不存在"));try{var rows=mapper.readTree(x.rowsJson());for(var row:rows){var scope=row.path("scope").asText();if("RND".equals(scope)||"PRODUCTION".equals(scope))requireImportPermission(Scope.valueOf(scope));}return new ImportView(x.id(),x.status(),rows,mapper.readTree(x.errorsJson()),x.committedAt());}catch(ApiException e){throw e;}catch(Exception e){throw new ApiException(ApiErrorCode.INTERNAL_ERROR,"导入数据损坏",e);}}
    private static Map<String,Integer> columns(JsonNode header){
        var result=new HashMap<String,Integer>();
        for(int i=0;i<header.size();i++){
            var name=cell(header,i);var key=switch(name){
                case "物料编码","产品编码","productCode"->"productCode";
                case "物料名称","产品名称","productName"->"productName";
                case "类别","category"->"category";
                case "库存归属","库存类型","scope"->"scope";
                case "批号","批次号","batchNo"->"batchNo";
                case "数量","quantity"->"quantity";
                case "单位","unit"->"unit";
                case "库位","storageLocation"->"storageLocation";
                case "盘点日期","业务日期","日期","businessDate"->"businessDate";
                default->null;};
            if(key!=null)result.put(key,i);
        }
        return result;
    }
    private static String value(JsonNode row,Map<String,Integer> columns,String field,int legacyIndex,boolean legacy){return cell(row,legacy?legacyIndex:columns.getOrDefault(field,-1));}
    private static String cell(JsonNode row,int index){return index<0?"":row.path(index).asText("").trim();}
    private static boolean blank(JsonNode row){for(JsonNode cell:row)if(!cell.asText("").isBlank())return false;return true;}
    private void requireImportPermission(Scope scope){
        if(authorization==null)return;
        var actor=ActorContext.required();
        authorization.require(new PermissionCheck(actor.organizationId(),actor.userId(),
                scope==Scope.RND?"inventory.rnd.import":"inventory.production.import","INVENTORY",null,"WRITE"));
    }
    private static void error(ArrayNode errors,int row,String field,String message){errors.addObject().put("rowNumber",row).put("field",field).put("message",message);}
    public record ImportView(UUID id,String status,JsonNode rows,JsonNode errors,java.time.Instant committedAt){}
}
